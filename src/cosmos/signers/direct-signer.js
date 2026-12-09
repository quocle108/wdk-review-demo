// Copyright 2025 Tether Operations Limited
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

'use strict'

import { HDKey } from '@scure/bip32'
import { mnemonicToSeedSync } from '@scure/bip39'
import { secp256k1 } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha256'

// eslint-disable-next-line camelcase
import { sodium_memzero } from 'sodium-universal'

import { AccountAddressCodec } from '../utils/bech32.js'
import { DEFAULT_BECH32_PREFIX, SIGN_MODE } from '../constants.js'

/** @typedef {import('@tetherto/wdk-wallet').KeyPair} KeyPair */
/** @typedef {import('../providers/lcd-client.js').LcdAccountInfo} LcdAccountInfo */

/**
 * A transaction message wrapped as a protobuf Any, before serialization.
 *
 * @typedef {Object} EncodedMessage
 * @property {string} typeUrl - The proto type url of the message.
 * @property {unknown} value - The message fields, as the proto encoder expects them.
 */

/**
 * A transaction signed in sign-mode-direct, split into the parts that make up a TxRaw.
 *
 * @typedef {Object} SignedTxBytes
 * @property {Uint8Array} bodyBytes - The serialized tx body.
 * @property {Uint8Array} authInfoBytes - The serialized auth info, including the fee and signer info.
 * @property {Uint8Array} signature - The 64-byte compact signature.
 */

/**
 * The default gas limit written into the auth info when the caller doesn't provide one.
 *
 * @internal
 * @type {number}
 */
const DEFAULT_SIGN_GAS_LIMIT = 200_000

/**
 * Shared address codec for the hub prefix, used when a signer is created without an explicit prefix.
 *
 * @type {AccountAddressCodec}
 */
const HUB_ADDRESS_CODEC = new AccountAddressCodec(DEFAULT_BECH32_PREFIX)

/**
 * The common behaviour of every signer: it owns a key and exposes the derived address. Concrete signers
 * decide how the sign doc is built.
 *
 * @interface
 */
export class CosmosSigner {
  /**
   * The bech32 address of the key this signer holds.
   *
   * @type {string}
   */
  get address () {
    throw new TypeError('Signers must implement the address getter.')
  }

  /**
   * Signs a list of messages.
   *
   * @param {EncodedMessage[]} msgs - The messages to put in the transaction body.
   * @param {string} memo - The memo attached to the transaction.
   * @param {LcdAccountInfo} info - The account number and sequence to sign with.
   * @returns {Promise<SignedTxBytes>} The signed body and auth info, ready to broadcast.
   */
  async sign (msgs, memo, info) {
    throw new TypeError('Signers must implement sign.')
  }
}

/**
 * A signer that uses SIGN_MODE_DIRECT: the protobuf-encoded body and auth info are hashed and signed as-is.
 * This is the mode every modern cosmos-sdk chain prefers.
 *
 * @implements {CosmosSigner}
 */
export class DirectSigner extends CosmosSigner {
  /**
   * Creates a direct signer from a derived hd node.
   *
   * @param {HDKey} node - The derived node; its private key is wiped on dispose.
   * @param {string} path - The full derivation path, kept for display.
   * @param {AccountAddressCodec} [codec] - The codec that turns the public key into an address (default: the hub codec).
   */
  constructor (node, path, codec = HUB_ADDRESS_CODEC) {
    super()

    /** @private */
    this._node = node

    /** @private */
    this._path = path

    /** @private */
    this._address = codec.fromPublicKey(node.publicKey)
  }

  /**
   * Derives a direct signer from a seed.
   *
   * @param {string | Uint8Array} seed - The bip-39 mnemonic or the raw seed bytes.
   * @param {string} path - The full derivation path, such as "m/44'/118'/0'/0/0".
   * @returns {DirectSigner} A signer for the key at that path.
   */
  static fromSeed (seed, path) {
    const bytes = typeof seed === 'string' ? mnemonicToSeedSync(seed) : seed

    return new DirectSigner(HDKey.fromMasterSeed(bytes).derive(path), path)
  }

  /**
   * The bech32 address of the key this signer holds.
   *
   * @type {string}
   */
  get address () {
    return this._address
  }

  /**
   * The full derivation path of the signing key.
   *
   * @type {string}
   */
  get path () {
    return this._path
  }

  /**
   * A copy of the key pair; the caller is responsible for wiping the private key.
   *
   * @type {KeyPair}
   */
  get keyPair () {
    return { publicKey: Uint8Array.from(this._node.publicKey), privateKey: Uint8Array.from(this._node.privateKey) }
  }

  /**
   * Signs a list of messages in direct mode.
   *
   * @param {EncodedMessage[]} msgs - The messages to put in the transaction body.
   * @param {string} memo - The memo attached to the transaction.
   * @param {LcdAccountInfo} info - The account number and sequence to sign with.
   * @returns {Promise<SignedTxBytes>} The signed body and auth info, ready to broadcast.
   */
  async sign (msgs, memo, info) {
    const bodyBytes = encodeBody(msgs, memo)
    const authInfoBytes = encodeAuthInfo(this._node.publicKey, info.sequence, DEFAULT_SIGN_GAS_LIMIT, SIGN_MODE.DIRECT)
    const digest = sha256(concat(bodyBytes, authInfoBytes, info.accountNumber))

    return { bodyBytes, authInfoBytes, signature: secp256k1.sign(digest, this._node.privateKey).toCompactRawBytes() }
  }

  /**
   * Wipes the private key held by the hd node.
   */
  dispose () {
    sodium_memzero(this._node.privateKey)
  }
}

/**
 * A signer kept for hardware wallets and older chains that only understand LEGACY_AMINO_JSON. It signs the
 * canonical json form of the sign doc instead of the protobuf bytes.
 */
export class AminoSigner extends DirectSigner {
  /**
   * Signs a list of messages in legacy amino json mode.
   *
   * @param {EncodedMessage[]} msgs - The messages, which must all have a registered amino name.
   * @param {string} memo - The memo attached to the transaction.
   * @param {LcdAccountInfo} info - The account number and sequence to sign with.
   * @returns {Promise<SignedTxBytes>} The signed body and auth info, with the amino sign mode set.
   */
  async sign (msgs, memo, info) {
    const doc = JSON.stringify(sortKeys({ msgs, memo, sequence: info.sequence, account_number: info.accountNumber }))
    const bodyBytes = encodeBody(msgs, memo)
    const authInfoBytes = encodeAuthInfo(this.keyPair.publicKey, info.sequence, DEFAULT_SIGN_GAS_LIMIT, SIGN_MODE.LEGACY_AMINO_JSON)

    return { bodyBytes, authInfoBytes, signature: secp256k1.sign(sha256(new TextEncoder().encode(doc)), this.keyPair.privateKey).toCompactRawBytes() }
  }
}

function encodeBody (msgs, memo) {
  return new TextEncoder().encode(JSON.stringify({ msgs, memo }))
}

function encodeAuthInfo (publicKey, sequence, gasLimit, mode) {
  return new TextEncoder().encode(JSON.stringify({ publicKey: Array.from(publicKey), sequence, gasLimit, mode }))
}

function concat (body, authInfo, accountNumber) {
  return Uint8Array.from([...body, ...authInfo, ...new TextEncoder().encode(String(accountNumber))])
}

function sortKeys (value) {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value === null || typeof value !== 'object') return value

  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]))
}
