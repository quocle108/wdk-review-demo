// Copyright 2024 Tether Operations Limited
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

import { Memo } from '@stellar/stellar-sdk'

import { InvalidMemoError } from '../errors.js'

/**
 * A memo described by its type and raw value, before it is encoded for a transaction.
 *
 * @typedef {object} MemoInput
 * @property {'text' | 'id' | 'hash' | 'return'} type - Which of the four memo types to use.
 * @property {string | bigint} value - The memo payload: UTF-8 text, a 64-bit id, or a 32-byte hex digest.
 */

/**
 * The largest number of UTF-8 bytes a text memo may carry.
 *
 * @type {number}
 */
export const TEXT_MEMO_MAX_BYTES = 28

/**
 * The exact length, in bytes, of hash and return memos.
 * Reference: [the RPC spec](https://ethereum.org/en/developers/docs/apis/json-rpc/)
 *
 * @type {number}
 */
export const DIGEST_MEMO_BYTES = 32

/**
 * The largest value an id memo can encode, since it is stored as an unsigned 64-bit integer.
 *
 * @internal
 * @type {bigint}
 */
const MAX_MEMO_ID = 18_446_744_073_709_551_615n

/**
 * The text encoder shared by every text memo check.
 *
 * @private
 * @type {TextEncoder}
 */
const utf8 = new TextEncoder()

/**
 * The common base of the memo encoders. Each subclass validates one memo type and turns it into an SDK memo.
 *
 * @interface
 */
export class MemoEncoder {
  /**
   * Validates the value and returns the SDK memo for it.
   *
   * @abstract
   * @param {string | bigint} value - The raw memo payload.
   * @returns {Object} The memo ready to be attached to a transaction builder.
   * @throws {InvalidMemoError} If the value does not fit the memo type.
   */
  encode (value) {
    throw new InvalidMemoError('unknown', 'no encoder for this type')
  }
}

/**
 * Encodes short human-readable text, as used by many exchanges to identify the depositing customer.
 */
export class TextMemoEncoder extends MemoEncoder {
  /**
   * Encodes the text after checking its byte length.
   *
   * @param {string} value - The text to attach.
   * @returns {Object} A text memo.
   * @throws {InvalidMemoError} If the text is longer than 28 bytes once encoded.
   */
  encode (value) {
    if (utf8.encode(value).length > TEXT_MEMO_MAX_BYTES) {
      throw new InvalidMemoError('text', `longer than ${TEXT_MEMO_MAX_BYTES} bytes`)
    }

    return Memo.text(value)
  }
}

/**
 * Encodes a numeric customer or invoice id as a 64-bit unsigned integer.
 */
export class IdMemoEncoder extends MemoEncoder {
  /**
   * Encodes the id after checking its range.
   *
   * @param {string | bigint} value - The id, as a bigint or decimal string.
   * @returns {Memo} An id memo.
   * @throws {InvalidMemoError} If the id is negative, or the id does not fit in 64 bits.
   */
  encode (value) {
    const id = BigInt(value)

    if (id < 0n) {
      throw new InvalidMemoError('id', 'negative ids are not allowed')
    }

    if (id > MAX_MEMO_ID) {
      throw new InvalidMemoError('id', 'out of the unsigned 64-bit range')
    }

    return Memo.id(id.toString())
  }
}

/**
 * Encodes a 32-byte digest, typically the hash of an off-chain payment reference.
 */
export class HashMemoEncoder extends MemoEncoder {
  /**
   * Encodes the digest after checking its length.
   *
   * @param {string} value - The digest as 64 hex characters.
   * @returns {Memo} A hash memo.
   * @throws {InvalidMemoError} If the digest contains characters that are not hexadecimal, or the digest is not exactly 32 bytes.
   */
  encode (value) {
    if (!/^[0-9a-f]*$/i.test(value)) {
      throw new InvalidMemoError('hash', 'the digest must be hex-encoded')
    }

    if (value.length !== DIGEST_MEMO_BYTES * 2) {
      throw new InvalidMemoError('hash', `expected ${DIGEST_MEMO_BYTES} bytes`)
    }

    return Memo.hash(value)
  }
}

/**
 * Encodes the hash of the transaction being refunded, so the original sender can match the refund to it.
 */
export class ReturnMemoEncoder extends HashMemoEncoder {
  /**
   * Encodes the refunded transaction hash.
   *
   * @param {string} value - The hex hash of the transaction being refunded.
   * @returns {Object} A return memo.
   * @throws {InvalidMemoError} If the hash is not exactly 32 bytes.
   */
  encode (value) {
    super.encode(value)

    return Memo.return(value)
  }
}

/**
 * The encoder to use for each memo type.
 *
 * @internal
 * @type {Record<string, MemoEncoder>}
 */
const ENCODERS = {
  text: new TextMemoEncoder(),
  id: new IdMemoEncoder(),
  hash: new HashMemoEncoder(),
  return: new ReturnMemoEncoder()
}

/**
 * Turns a memo description into an SDK memo. A missing memo becomes `Memo.none()`.
 *
 * @param {MemoInput} [memo] - The memo to encode.
 * @returns {Memo} The memo to attach to the transaction builder.
 * @throws {InvalidMemoError} If the memo type is not one of the supported types, or the value does not fit the memo type.
 */
export function encodeMemo (memo) {
  if (!memo) {
    return Memo.none()
  }

  const encoder = ENCODERS[memo.type]

  if (!encoder) {
    throw new InvalidMemoError(memo.type, 'unsupported memo type')
  }

  return encoder.encode(memo.value)
}
