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

import { bech32 } from '@scure/base'
import { ripemd160 } from '@noble/hashes/ripemd160'
import { sha256 } from '@noble/hashes/sha256'

import { InvalidBech32AddressError } from '../errors.js'

/**
 * A bech32 string split into its human-readable part and raw payload.
 *
 * @typedef {Object} DecodedBech32
 * @property {string} prefix - The human-readable part before the '1' separator.
 * @property {Uint8Array} data - The payload bytes, converted back from 5-bit words.
 */

/**
 * The longest bech32 string the codec accepts. Cosmos addresses for module and ica accounts are 32 bytes,
 * which encode past the bip-173 limit of 90 characters.
 *
 * @type {number}
 */
export const BECH32_MAX_LENGTH = 1_023

/**
 * Byte length of an account address derived from a secp256k1 public key (ripemd160 of sha256).
 *
 * @type {number}
 */
export const ACCOUNT_ADDRESS_LENGTH = 20

/**
 * Byte length of an address that belongs to a module or interchain account, derived with sha256 only.
 *
 * @type {number}
 */
export const MODULE_ADDRESS_LENGTH = 32

/**
 * The suffix the staking module adds to a chain prefix to form validator operator addresses.
 *
 * @type {string}
 */
const VALOPER_SUFFIX = 'valoper'

/**
 * Suffixes of the other address kinds a chain derives from its base prefix, in the order the sdk documents them.
 *
 * @internal
 * @type {string[]}
 */
export const DERIVED_PREFIX_SUFFIXES = ['pub', VALOPER_SUFFIX, 'valoperpub', 'valcons', 'valconspub']

/**
 * Converts between raw bytes and bech32 strings. The base codec is chain-agnostic; subclasses pin a prefix.
 */
export class Bech32Codec {
  /**
   * Creates a codec for a prefix.
   *
   * @param {string} prefix - The human-readable part every encoded string starts with.
   */
  constructor (prefix) {
    /**
     * The human-readable part this codec writes and expects.
     *
     * @protected
     * @type {string}
     */
    this._prefix = prefix
  }

  /**
   * Encodes bytes as a bech32 string.
   *
   * @param {Uint8Array} bytes - The payload to encode.
   * @returns {string} The encoded string, using this codec's prefix.
   */
  encode (bytes) {
    return bech32.encode(this._prefix, bech32.toWords(bytes), BECH32_MAX_LENGTH)
  }

  /**
   * Decodes a bech32 string and checks its prefix.
   *
   * @param {string} value - The encoded address.
   * @returns {Uint8Array} The payload bytes.
   * @throws {InvalidBech32AddressError} If the string is not valid bech32.
   * @throws {InvalidBech32AddressError} If the string carries a prefix other than the codec's.
   */
  decode (value) {
    const { prefix, data } = decodeBech32(value)

    if (prefix !== this._prefix) {
      throw new InvalidBech32AddressError(value, this._prefix)
    }

    return data
  }
}

/**
 * A codec for regular user accounts. It also knows how to turn a compressed public key into an address.
 */
export class AccountAddressCodec extends Bech32Codec {
  /**
   * Derives the address of a secp256k1 public key.
   *
   * @param {Uint8Array} publicKey - The 33-byte compressed public key.
   * @returns {string} The bech32 account address that owns the key.
   */
  fromPublicKey (publicKey) {
    return this.encode(ripemd160(sha256(publicKey)))
  }
}

/**
 * A codec for validator operator addresses ('cosmosvaloper1…'). It shares the payload with the matching
 * account address, so it can convert in both directions.
 */
export class ValidatorAddressCodec extends Bech32Codec {
  /**
   * Creates a validator codec from the chain's base prefix.
   *
   * @param {string} basePrefix - The account prefix of the chain, such as 'osmo'.
   */
  constructor (basePrefix) {
    super(basePrefix + VALOPER_SUFFIX)

    /** @private */
    this._accounts = new AccountAddressCodec(basePrefix)
  }

  /**
   * Converts a validator operator address into the address of the account that operates it.
   *
   * @param {string} valoper - The operator address.
   * @returns {string} The self-delegation account address of the validator.
   */
  toAccountAddress (valoper) {
    return this._accounts.encode(this.decode(valoper))
  }
}

/**
 * Splits a bech32 string into prefix and payload without checking which prefix it carries.
 *
 * @param {string} value - The string to decode.
 * @returns {DecodedBech32} The prefix and the payload bytes.
 * @throws {InvalidBech32AddressError} If the checksum does not match the data.
 * @throws {InvalidBech32AddressError} If the string contains characters outside the bech32 alphabet.
 */
export function decodeBech32 (value) {
  try {
    const { prefix, words } = bech32.decode(value, BECH32_MAX_LENGTH)

    return { prefix, data: bech32.fromWords(words) }
  } catch (error) {
    throw new InvalidBech32AddressError(value, '?')
  }
}

/**
 * Tells whether a payload has the length of a user account or a module account.
 *
 * @param {Uint8Array} data - The decoded payload.
 * @returns {boolean} True if the payload could be an address.
 */
export function hasAddressLength (data) {
  return data.length === ACCOUNT_ADDRESS_LENGTH || data.length === MODULE_ADDRESS_LENGTH
}
