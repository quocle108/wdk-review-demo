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

import { InvalidVaaError } from '../errors.js'
import { GUARDIAN_QUORUM, PAYLOAD_TRANSFER, PAYLOAD_TRANSFER_WITH_PAYLOAD } from '../constants.js'

/** @typedef {import('../types.js').SignedVaa} SignedVaa */
/** @typedef {import('../types.js').OnChainMessageId} OnChainMessageId */
/** @typedef {import('../types.js').OnChainAssetMeta} OnChainAssetMeta */
/** @typedef {import('../types.js').UniversalAddress} UniversalAddress */

/**
 * The decoded body of a token bridge transfer payload.
 *
 * @typedef {Object} TransferPayload
 * @property {number} payloadId - Either 1 for a plain transfer or 3 for a transfer with payload.
 * @property {bigint} amount - The normalised amount, truncated to 8 decimals.
 * @property {UniversalAddress} tokenAddress - The original token.
 * @property {number} tokenChain - The chain of the original token.
 * @property {UniversalAddress} to - The recipient on the target chain.
 * @property {number} toChain - The target chain.
 * @property {bigint} fee - The relayer fee for payload 1, always zero for payload 3.
 */

/**
 * Parses the binary form of a VAA.
 *
 * @param {Uint8Array} bytes - The raw VAA as served by the guardian api.
 * @returns {SignedVaa} The header, signatures, emitter details and payload.
 * @throws {InvalidVaaError} If the bytes are shorter than a VAA header.
 * @throws {InvalidVaaError} If the version byte is not 1.
 */
export function parseVaa (bytes) {
  if (bytes.length < 57) {
    throw new InvalidVaaError('The VAA is shorter than its header.')
  }

  if (bytes[0] !== 1) {
    throw new InvalidVaaError(`Unknown VAA version ${bytes[0]}.`)
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset)
  const signerCount = bytes[5]
  const body = 6 + signerCount * 66
  const signatures = []

  for (let i = 0; i < signerCount; i++) {
    signatures.push(Buffer.from(bytes.slice(6 + i * 66, 6 + (i + 1) * 66)).toString('hex'))
  }

  return {
    version: bytes[0],
    guardianSetIndex: view.getUint32(1),
    signatures,
    messageId: {
      emitterChain: view.getUint16(body + 8),
      emitterAddress: '0x' + Buffer.from(bytes.slice(body + 10, body + 42)).toString('hex'),
      sequence: view.getBigUint64(body + 42)
    },
    payload: '0x' + Buffer.from(bytes.slice(body + 51)).toString('hex')
  }
}

/**
 * Checks that a VAA carries enough guardian signatures.
 *
 * @param {SignedVaa} vaa - The parsed VAA.
 * @param {number} [quorum] - The minimum number of signatures required (default: 13).
 * @returns {boolean} True if the signature count reaches the quorum.
 */
export function hasQuorum (vaa, quorum = GUARDIAN_QUORUM) {
  return vaa.signatures.length >= quorum
}

/**
 * Builds the key the guardian api uses to look up a message.
 *
 * @param {OnChainMessageId} messageId - The emitter chain, emitter address and sequence.
 * @param {string} [separator] - The character placed between the three parts (default: '/').
 * @returns {string} The lookup key, such as 2/0000...abcd/1024.
 */
export function messageKey (messageId, separator = '/') {
  return [messageId.emitterChain, messageId.emitterAddress.replace(/^0x/, ''), messageId.sequence].join(separator)
}

/**
 * Decodes a token bridge transfer from a VAA payload.
 *
 * @param {string} payload - The hex payload of the VAA.
 * @returns {TransferPayload} The amount, token, recipient and fee of the transfer.
 * @throws {InvalidVaaError} If the payload is not a token bridge transfer.
 */
export function decodeTransferPayload (payload) {
  const bytes = Buffer.from(payload.replace(/^0x/, ''), 'hex')
  const payloadId = bytes[0]

  if (payloadId !== PAYLOAD_TRANSFER && payloadId !== PAYLOAD_TRANSFER_WITH_PAYLOAD) {
    throw new InvalidVaaError(`Unexpected payload id ${payloadId}.`)
  }

  return {
    payloadId,
    amount: BigInt('0x' + bytes.slice(1, 33).toString('hex')),
    tokenAddress: '0x' + bytes.slice(33, 65).toString('hex'),
    tokenChain: bytes.readUInt16BE(65),
    to: '0x' + bytes.slice(67, 99).toString('hex'),
    toChain: bytes.readUInt16BE(99),
    fee: payloadId === PAYLOAD_TRANSFER ? BigInt('0x' + bytes.slice(101, 133).toString('hex')) : 0n
  }
}

/**
 * Decodes an asset meta attestation from a VAA payload.
 *
 * @param {string} payload - The hex payload of an attestation VAA.
 * @returns {OnChainAssetMeta} The token address, chain, decimals, symbol and name being attested.
 * @throws {InvalidVaaError} If the payload id is not 2.
 */
export function decodeAssetMeta (payload) {
  const bytes = Buffer.from(payload.replace(/^0x/, ''), 'hex')

  if (bytes[0] !== 2) {
    throw new InvalidVaaError('Not an asset meta attestation.')
  }

  const text = (start) => bytes.slice(start, start + 32).toString('utf8').replace(/\0+$/, '')

  return {
    tokenAddress: '0x' + bytes.slice(1, 33).toString('hex'),
    tokenChain: bytes.readUInt16BE(33),
    decimals: bytes[35],
    symbol: text(36),
    name: text(68)
  }
}

/**
 * Scales a token bridge amount between the 8-decimal wire format and the token's own decimals.
 *
 * @param {bigint} amount - The amount to convert.
 * @param {number} decimals - The decimals of the token.
 * @param {boolean} [toWire] - Convert from token units to wire units instead of the reverse (default: true).
 * @returns {bigint} The converted amount; dust below 8 decimals is dropped when going to the wire.
 */
export function normalizeAmount (amount, decimals, toWire = true) {
  if (decimals <= 8) {
    return amount
  }

  const factor = 10n ** BigInt(decimals - 8)
  return toWire ? amount / factor : amount * factor
}
