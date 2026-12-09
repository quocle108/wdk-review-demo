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

import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'

import { CosmosWalletError } from '../errors.js'
import { DEFAULT_IBC_TIMEOUT_NS, IBC_TRANSFER_PORT, MSG_TYPE_URLS } from '../constants.js'

/** @typedef {import('../signers/direct-signer.js').EncodedMessage} EncodedMessage */

/**
 * The parameters of an ics-20 fungible token transfer to another chain.
 *
 * @typedef {Object} ResolvedIbcTransferOptions
 * @property {string} sourceChannel - The channel on the sending chain, such as 'channel-141'.
 * @property {string} receiver - The bech32 address on the destination chain.
 * @property {string} denom - The denomination to send; ibc vouchers use their 'ibc/…' hash form.
 * @property {number | bigint} amount - The amount to send, in base units.
 * @property {string} [memo] - A memo forwarded to the destination chain, e.g. for packet-forward middleware.
 * @property {bigint} [timeoutNs] - How long the packet stays valid, in nanoseconds from now.
 */

/**
 * The origin of an ibc voucher, recovered from the trace behind its hashed denomination.
 *
 * @typedef {Object} IbcDenomTrace
 * @property {string} path - The chain of 'port/channel' hops the token took, joined with '/'.
 * @property {string} baseDenom - The denomination on the token's origin chain.
 */

/**
 * Channels known to be stable for routing usdt and atom between the hub and the chains the wallet supports,
 * keyed by destination chain id.
 *
 * @type {Readonly<{ [key: string]: string }>}
 */
export const HUB_CHANNELS = Object.freeze({
  'osmosis-1': 'channel-141',
  'noble-1': 'channel-536',
  'neutron-1': 'channel-569'
})

/**
 * The prefix of every ibc voucher denomination; the rest of the string is the hex sha256 of the trace.
 *
 * @type {string}
 */
export const IBC_DENOM_PREFIX = 'ibc/'

/**
 * The longest memo relayers forward without truncation. Packet-forward memos past this size are rejected by
 * several relayer implementations.
 *
 * @private
 * @internal
 * @type {number}
 */
const MAX_FORWARD_MEMO_BYTES = 32_768

/**
 * The number of nanoseconds in one millisecond, used to turn Date.now() into a packet timeout timestamp.
 *
 * @type {bigint}
 */
const NS_PER_MS = 1_000_000n

/**
 * The base class of the failures that stop an ibc transfer message from being built.
 * @extends {CosmosWalletError}
 */
export class IbcTransferError extends CosmosWalletError {}

/**
 * A forward memo that is larger than relayers are willing to carry.
 */
export class IbcMemoTooLargeError extends IbcTransferError {
  /**
   * Creates an oversized-memo error.
   *
   * @param {number} size
   */
  constructor (size) {
    super(`The ibc memo is ${size} bytes; relayers accept at most ${MAX_FORWARD_MEMO_BYTES}.`)
  }
}

/**
 * An ibc voucher denomination whose hash part isn't 64 hex characters.
 */
export class MalformedIbcDenomError extends IbcTransferError {
  /**
   * Creates a malformed-denomination error.
   *
   * @param {string} denom: The voucher denomination that failed validation.
   */
  constructor (denom) {
    super(`'${denom}' is not a well-formed ibc voucher denomination.`)
  }
}

/**
 * Builds an ics-20 MsgTransfer.
 *
 * @param {string} sender - The bech32 address of the sending account.
 * @param {IbcTransferOptions} options - The transfer parameters.
 * @returns {EncodedMessage} The message, ready to be signed.
 * @throws {IbcMemoTooLargeError} If the memo is too large to be relayed.
 */
export function buildIbcTransfer (sender, options) {
  const memo = options.memo ?? ''
  const size = new TextEncoder().encode(memo).length

  if (size > MAX_FORWARD_MEMO_BYTES) {
    throw new IbcMemoTooLargeError(size)
  }

  const timeout = BigInt(Date.now()) * NS_PER_MS + (options.timeoutNs ?? DEFAULT_IBC_TIMEOUT_NS)

  return {
    typeUrl: MSG_TYPE_URLS.ibcTransfer,
    value: {
      sourcePort: IBC_TRANSFER_PORT,
      sourceChannel: options.sourceChannel,
      token: { denom: options.denom, amount: String(options.amount) },
      sender,
      receiver: options.receiver,
      timeoutTimestamp: timeout,
      memo
    }
  }
}

/**
 * Computes the voucher denomination a token receives on the destination chain.
 *
 * @param {Object} trace - The hops and the base denomination of the token.
 * @returns {string} The 'ibc/<HASH>' denomination.
 */
export function toIbcDenom (trace) {
  const hash = sha256(new TextEncoder().encode(`${trace.path}/${trace.baseDenom}`))

  return IBC_DENOM_PREFIX + bytesToHex(hash).toUpperCase()
}

/**
 * Checks that a voucher denomination has the expected shape.
 *
 * @param {string} denom - The denomination to check.
 * @throws {MalformedIbcDenomError} If the denomination starts with 'ibc/' but the hash is malformed.
 */
export function assertIbcDenom (denom) {
  if (denom.startsWith(IBC_DENOM_PREFIX) && !/^[0-9A-F]{64}$/.test(denom.slice(IBC_DENOM_PREFIX.length))) {
    throw new MalformedIbcDenomError(denom)
  }
}
