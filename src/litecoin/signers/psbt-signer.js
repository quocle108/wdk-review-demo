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
import { payments, Psbt } from 'bitcoinjs-lib'

// eslint-disable-next-line camelcase
import { sodium_memzero } from 'sodium-universal'

import { LITECOIN_MAINNET } from '../constants.js'
import { SignatureVerificationError } from '../errors.js'

/** @typedef {import('bitcoinjs-lib').Network} Network */
/** @typedef {import('@tetherto/wdk-wallet').KeyPair} KeyPair */
/** @typedef {import('../transports/electrum-client.js').ElectrumUnspent} ElectrumUnspent */

/**
 * A previous output the signer is asked to spend, with the data its sighash commits to.
 *
 * @typedef {Object} SignableInput
 * @property {string} txHash - The id of the transaction that created the output being spent.
 * @property {number} txPos - The index of that output.
 * @property {bigint} value - The output value, needed for the segwit sighash.
 * @property {number} [sequence] - The nSequence of the input (default: 4294967295).
 */

/**
 * A payment the signed transaction will create.
 *
 * @typedef {Object} TmpSignableOutput
 * @property {string} address - The address that receives the output.
 * @property {bigint} value - The output value, in litoshis.
 */

/**
 * A transaction skeleton handed to the signer before any witness is attached.
 *
 * @typedef {Object} UnsignedLitecoinTx
 * @property {SignableInput[]} inputs - The outputs being spent.
 * @property {SignableOutput[]} outputs - The outputs being created.
 */

/**
 * The bitcoinjs bip32 version bytes for litecoin, which differ from the 'Ltub' bytes litecoin core exports.
 *
 * @type {Readonly<Record<string, number>>}
 * @private
 */
const LTC_BIP32_VERSIONS = Object.freeze({ private: LITECOIN_MAINNET.bip32.private, public: LITECOIN_MAINNET.bip32.public })

/**
 * The psbt version the signer writes. Version 0 is what every litecoin wallet and hardware device reads.
 *
 * @internal
 * @type {number}
 */
const PSBT_VERSION = 0

/** @interface */
export class LitecoinSigner {
  /**
   * Signs every input of a transaction.
   *
   * @param {UnsignedLitecoinTx} tx - The inputs and outputs to sign.
   * @returns {Promise<string>} The fully signed transaction, hex encoded.
   */
  async signTransaction (tx) {
    throw new TypeError('signTransaction must be implemented.')
  }

  /**
   * Signs a message with the litecoin message prefix.
   *
   * @param {string} message — The text to sign.
   * @returns {Promise<string>} The base64-encoded compact signature.
   */
  async signMessage (message) {
    throw new TypeError('signMessage must be implemented.')
  }
}

/**
 * Signs native segwit (p2wpkh) inputs with a key derived along a bip-84 path.
 *
 * @implements {LitecoinSigner}
 */
export class Bip84Signer extends LitecoinSigner {
  /**
   * Creates a signer from a derived hd node.
   *
   * @param {HDKey} node - The derived node; the signer takes ownership and wipes it on dispose.
   * @param {string} path - The derivation path of the node.
   * @param {Network | undefined} network - The litecoin network parameters (default: mainnet).
   */
  constructor (node, path, network = LITECOIN_MAINNET) {
    super()

    /** @private */
    this._node = node

    /** @private */

    this._path = path

    /**
     * The network the signer creates addresses and scripts for.
     *
     * @protected
     * @type {Network}
     */
    this._network = network
  }

  /**
   * Derives a signer from a seed.
   *
   * @param {string | Uint8Array} seed - The bip-39 mnemonic or the raw seed bytes.
   * @param {string} path - The full bip-84 path, for instance "m/84'/2'/0'/0/0".
   * @returns {Object} A signer for the key at that path.
   */
  static fromSeed (seed, path) {
    const bytes = typeof seed === 'string' ? mnemonicToSeedSync(seed) : seed

    return new Bip84Signer(HDKey.fromMasterSeed(bytes, LTC_BIP32_VERSIONS).derive(path), path)
  }

  /**
   * The 'ltc1q…' address that belongs to the signing key.
   *
   * @type {string}
   */
  get address () {
    return payments.p2wpkh({ pubkey: this._node.publicKey, network: this._network }).address
  }

  /**
   * The derivation path the key was derived at. See https://docs.safe.global/sdk/protocol-kit for details.
   *
   * @type {string}
   */
  get path () {
    return this._path
  }

  /**
   * A copy of the key pair.
   *
   * @type {KeyPair}
   */
  get keyPair () {
    return { publicKey: Uint8Array.from(this._node.publicKey), privateKey: Uint8Array.from(this._node.privateKey) }
  }

  /**
   * Signs every input of a transaction and finalizes the psbt.
   *
   * @param {{ inputs: SignableInput[], outputs: SignableOutput[] }} tx - The inputs and outputs to sign.
   * @returns {Promise<string>} The fully signed transaction, hex encoded.
   * @throws {SignatureVerificationError} If any produced signature fails to verify.
   */
  async signTransaction (tx) {
    const psbt = new Psbt({ network: this._network })

    psbt.setVersion(2)
    psbt.setLocktime(PSBT_VERSION)

    const script = payments.p2wpkh({ pubkey: this._node.publicKey, network: this._network }).output

    for (const input of tx.inputs) {
      psbt.addInput({ hash: input.txHash, index: input.txPos, sequence: input.sequence, witnessUtxo: { script, value: input.value } })
    }

    for (const output of tx.outputs) {
      psbt.addOutput(output)
    }

    const signer = { publicKey: this._node.publicKey, sign: (hash) => this._node.sign(hash) }

    tx.inputs.forEach((_, index) => {
      psbt.signInput(index, signer)

      if (!psbt.validateSignaturesOfInput(index, () => true)) {
        throw new SignatureVerificationError(index)
      }
    })

    return psbt.finalizeAllInputs().extractTransaction().toHex()
  }

  /**
   * Wipes the private key.
   */
  dispose () {
    sodium_memzero(this._node.privateKey)
  }
}

/**
 * Signs nested segwit (p2sh-p2wpkh) inputs, for accounts restored from older litecoin wallets that used
 * bip-49 'M…' addresses.
 * @extends Bip84Signer
 */
export class Bip49Signer extends Bip84Signer {
  /**
   * The 'M…' p2sh address that wraps the signing key's witness program.
   *
   * @type {string}
   */
  get address () {
    const redeem = payments.p2wpkh({ pubkey: this.keyPair.publicKey, network: this._network })

    return payments.p2sh({ redeem, network: this._network }).address
  }
}

/**
 * A signer that can't sign. It exists so that a watch-only account can share the code paths of a signing one
 * and fail with a clear message.
 * @extends {LitecoinSigner}
 */
export default class WatchOnlySigner extends LitecoinSigner {
  /**
   * Refuses to sign.
   *
   * @param {UnsignedLitecoinTx} tx - The transaction that won't be signed.
   * @returns {Promise<string>} Never resolves; always rejects.
   * @throws {SignatureVerificationError} Always, since there's no key to sign with.
   */
  async signTransaction (tx) {
    throw new SignatureVerificationError(0)
  }
}
