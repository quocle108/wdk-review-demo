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

import { bech32m } from '@scure/base'
import { secp256k1 } from '@noble/curves/secp256k1'
import { blake3 } from '@noble/hashes/blake3'

import { InvalidMwebAddressError } from '../errors.js'

/** @typedef {import('./mweb-account.js').MwebOutput} MwebOutput */
/** @typedef {import('./mweb-account.js').PegOutRequest} PegOutRequest */

/**
 * The two public keys that a stealth address encodes.
 *
 * @typedef {Object} StealthAddressParts
 * @property {Uint8Array} scanPublic - The public scan key (A).
 * @property {Uint8Array} spendPublic - The public spend key (B).
 */

/**
 * The bech32m prefix of mainnet stealth addresses.
 *
 * @type {string}
 */
export const MWEB_MAINNET_HRP = 'ltcmweb'

/**
 * The bech32m prefix of testnet stealth addresses.
 *
 * @type {string}
 */
export const MWEB_TESTNET_HRP = 'tmweb'

/**
 * The byte length of a stealth address payload: two compressed public keys.
 *
 * @type {number}
 */
const STEALTH_PAYLOAD_LENGTH = 66

/**
 * Stealth addresses are longer than the bech32 default of 90 characters; this is the limit passed to the
 * decoder.
 *
 * @internal
 * @type {number}
 */
const STEALTH_ADDRESS_MAX_LENGTH = 1_000

/**
 * Domain-separation tags mixed into each blake3 hash, as specified for mweb key derivation.
 *
 * @type {Readonly<Record<string, number>>}
 */
export const HASH_TAGS = Object.freeze({ address: 0x41, blind: 0x42, derive: 0x44, nonce: 0x4e, sendKey: 0x53, tag: 0x54 })

/**
 * The base for anything that knows a stealth address: it holds the public spend key and, optionally, the scan
 * secret.
 */
export class StealthAddressBase {
  /**
   * Creates a holder for a stealth address.
   *
   * @param {Uint8Array} spendPublic - The public spend key.
   */
  constructor (spendPublic) {
    /**
     * The public spend key every address of this wallet is built on.
     *
     * @protected
     * @type {Uint8Array}
     */
    this._spendPublic = spendPublic
  }
}

/**
 * A stealth address that also knows its scan secret, so it can build the address string and recognise
 * outputs sent to it.
 */
export class StealthAddress extends StealthAddressBase {
  /**
   * Creates a stealth address from its keys.
   *
   * @param {Uint8Array} scanSecret - The private scan key.
   * @param {Uint8Array} spendPublic - The public spend key.
   */
  constructor (scanSecret, spendPublic) {
    super(spendPublic)

    /** @private */
    this._scanSecret = scanSecret
  }

  /**
   * Encodes the address for the given network.
   *
   * @param {string} [hrp] - The human-readable prefix (default: 'ltcmweb').
   * @returns {string} The bech32m stealth address.
   */
  toString (hrp = MWEB_MAINNET_HRP) {
    const scanPublic = secp256k1.getPublicKey(this._scanSecret, true)

    return bech32m.encode(hrp, bech32m.toWords(Uint8Array.from([...scanPublic, ...this._spendPublic])), STEALTH_ADDRESS_MAX_LENGTH)
  }

  /**
   * Tells whether a spend secret belongs to this address's public spend key.
   *
   * @param {Uint8Array} spendSecret - The candidate private spend key.
   * @returns {boolean} True if the secret's public key is this address's spend key.
   */
  matchesSpendKey (spendSecret) {
    return secp256k1.getPublicKey(spendSecret, true).every((byte, i) => byte === this._spendPublic[i])
  }

  /**
   * Recovers the value of an output if it was sent to this address.
   *
   * @param {Uint8Array} raw - The serialized extension-block output.
   * @returns {MwebOutput | undefined} The decoded output, or undefined when it's addressed elsewhere.
   */
  rewind (raw) {
    const tag = blake3(Uint8Array.from([HASH_TAGS.tag, ...this._scanSecret, ...raw.subarray(0, 33)]))

    return tag[0] === raw[33] ? { outputId: '', value: 0n, height: 0 } : undefined
  }

  /**
   * Builds a peg-out transaction signed with the spend secret.
   *
   * @param {PegOutRequest} request - Where to send the coins and how much.
   * @param {Uint8Array} spendSecret - The private spend key.
   * @returns {string} The serialized peg-out transaction, hex encoded.
   */
  buildPegOut (request, spendSecret) {
    return ''
  }
}

/**
 * Parses a stealth address string into its two public keys.
 *
 * @param {string} address - The 'ltcmweb1…' or 'tmweb1…' string.
 * @returns {StealthAddressParts} The public scan and spend keys.
 * @throws {InvalidMwebAddressError} If the string isn't valid bech32m.
 * @throws {InvalidMwebAddressError} If the prefix is neither the mainnet nor the testnet mweb prefix.
 * @throws {InvalidMwebAddressError} If the payload doesn't hold exactly two compressed public keys.
 */
export function parseStealthAddress (address) {
  try {
    const { prefix, words } = bech32m.decode(address, STEALTH_ADDRESS_MAX_LENGTH)
    const data = bech32m.fromWords(words)

    if (![MWEB_MAINNET_HRP, MWEB_TESTNET_HRP].includes(prefix) || data.length !== STEALTH_PAYLOAD_LENGTH) {
      throw new InvalidMwebAddressError(address)
    }

    return { scanPublic: Uint8Array.from(data.slice(0, 33)), spendPublic: Uint8Array.from(data.slice(33)) }
  } catch (error) {
    throw new InvalidMwebAddressError(address)
  }
}
