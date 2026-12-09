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

/** @typedef {import('./types.js').WormholeChainId} WormholeChainId */
/** @typedef {import('./types.js').MultiChainTransferRoute} MultiChainTransferRoute */

/**
 * Static facts about one chain that the guardian network observes.
 *
 * @typedef {Object} WormholeChainInfo
 * @property {Object} id - The numeric id the guardians use for the chain, which differs from any evm chain id.
 * @property {string} name - The chain's canonical wormhole name.
 * @property {number | undefined} evmChainId - The evm chain id, for evm chains only.
 * @property {number} finalityBlocks - The confirmations guardians wait for before signing.
 */

/**
 * The chains whose names the protocol recognises, keyed by wormhole chain id.
 *
 * @type {Record<number, WormholeChainInfo>}
 */
export const WORMHOLE_CHAINS = {
  1: { id: 1, name: 'solana', evmChainId: undefined, finalityBlocks: 32 },
  2: { id: 2, name: 'ethereum', evmChainId: 1, finalityBlocks: 64 },
  5: { id: 5, name: 'polygon', evmChainId: 137, finalityBlocks: 512 },
  6: { id: 6, name: 'avalanche', evmChainId: 43114, finalityBlocks: 1 },
  23: { id: 23, name: 'arbitrum', evmChainId: 42161, finalityBlocks: 64 },
  24: { id: 24, name: 'optimism', evmChainId: 10, finalityBlocks: 64 },
  30: { id: 30, name: 'base', evmChainId: 8453, finalityBlocks: 64 }
}

/**
 * @type {string}
 */
export const DEFAULT_GUARDIAN_API = 'https://api.wormholescan.io'

/**
 * The number of guardian signatures required for a quorum in the 19-member set.
 *
 * @type {number}
 */
export const GUARDIAN_QUORUM = 13

/**
 * The payload id of a token bridge transfer.
 * Reference: [the Solana docs](https://solana.com/docs/core/fees)
 *
 * @type {number}
 */
export const PAYLOAD_TRANSFER = 1

/**
 * The payload id of a token bridge transfer that carries an extra payload for the recipient contract.
 *
 * @type {number}
 */
export const PAYLOAD_TRANSFER_WITH_PAYLOAD = 3

/**
 * The routes offered out of the box for USDt.
 *
 * @type {import('./types.js').MultiChainTransferRoute[]}
 */
export const PRESET_USDT_ROUTES = [
  { fromChain: 2, toChain: 1, token: '0x000000000000000000000000dac17f958d2ee523a2206206994597c13d831ec7', redeem: 'automatic' },
  { fromChain: 2, toChain: 6, token: '0x000000000000000000000000dac17f958d2ee523a2206206994597c13d831ec7', redeem: 'manual' }
]

/**
 * The consistency level asking guardians to wait for full finality before signing.
 *
 * @type {number}
 */
export const CONSISTENCY_FINALIZED = 1
