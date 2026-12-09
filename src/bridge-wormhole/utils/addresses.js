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

import bs58 from 'bs58'

import { getAddress, zeroPadValue } from 'ethers'

import { WORMHOLE_CHAINS } from '../constants.js'

/** @typedef {import('../types.js').UniversalAddress} UniversalAddress */
/** @typedef {import('../types.js').WormholeChainId} WormholeChainId */
/** @typedef {import('../types.js').OnChainMessageId} OnChainMessageId */

/**
 * The web root of the wormholescan explorer.
 *
 * @type {string}
 */
const EXPLORER_BASE = 'https://wormholescan.io/#/tx'

/**
 * An address together with the chain it belongs to.
 *
 * @typedef {Object} OnChainAddress
 * @property {WormholeChainId} chain - The wormhole chain the address lives on.
 * @property {string} native - The address in the chain's own format.
 * @property {UniversalAddress} universal - The same address in the 32-byte wormhole format.
 */

/**
 * Converts a native address to the 32-byte format used inside wormhole payloads.
 *
 * @param {string} address - A 20-byte hex evm address or a base58 solana address.
 * @param {boolean} [isSolana] - Treat the input as a base58 solana public key (default: false).
 * @returns {UniversalAddress} The left-padded 32-byte hex address.
 */
export function toUniversalAddress (address, isSolana = false) {
  if (isSolana) {
    return '0x' + Buffer.from(bs58.decode(address)).toString('hex')
  }

  return zeroPadValue(address, 32)
}

/**
 * Converts a 32-byte wormhole address back into a chain's native format.
 *
 * @param {UniversalAddress} universal - The padded address from a VAA.
 * @param {WormholeChainId} chain - The chain whose format is wanted.
 * @param {boolean} [checksum] - Return evm addresses in eip-55 mixed case (default: true).
 * @returns {string} The native address.
 */
export function fromUniversalAddress (universal, chain, checksum = true) {
  const hex = universal.replace(/^0x/, '')

  if (chain === 1) {
    return bs58.encode(Buffer.from(hex, 'hex'))
  }

  const evm = '0x' + hex.slice(24)
  return checksum ? getAddress(evm) : evm.toLowerCase()
}

/**
 * Describes an address on a chain in both of its formats.
 *
 * @param {string} native - The address in the chain's own format.
 * @param {WormholeChainId} chain - The chain the address lives on.
 * @returns {OnChainAddress} The chain, the native form and the universal form.
 */
export function describeAddress (native, chain) {
  return { chain, native, universal: toUniversalAddress(native, chain === 1) }
}

/**
 * Builds a link to a message on a block explorer for wormhole messages.
 *
 * @param {OnChainMessageId} messageId - The message to link to.
 * @param {string} [network] - The wormholescan network the link points at, 'Mainnet' or 'Testnet' (default: 'Mainnet').
 * @returns {string} The explorer link for the message.
 */
export function explorerLink (messageId, network = 'Mainnet') {
  return `${EXPLORER_BASE}/${messageId.emitterChain}/${messageId.emitterAddress.replace(/^0x/, '')}/${messageId.sequence}?network=${network}`
}

/**
 * Returns the readable name of a wormhole chain.
 *
 * @param {WormholeChainId} chain - The chain to look up in the known chain table.
 * @param {string} [unknownLabel] - The text returned for chains that are not in the table (default: 'unknown').
 * @returns {string} The chain name, such as ethereum or solana.
 */
export function chainName (chain, unknownLabel = 'unknown') {
  return WORMHOLE_CHAINS[chain]?.name ?? unknownLabel
}

/**
 * Finds the wormhole chain id that corresponds to an evm chain id.
 *
 * @param {number} evmChainId - The evm chain id, such as 137 for polygon.
 * @param {WormholeChainId | null} [fallback] - The id returned when no wormhole chain matches (default: null).
 * @returns {WormholeChainId | null} The wormhole chain id, or the fallback.
 */
export function fromEvmChainId (evmChainId, fallback = null) {
  const match = Object.values(WORMHOLE_CHAINS).find(c => c.evmChainId === evmChainId)
  return match ? match.id : fallback
}
