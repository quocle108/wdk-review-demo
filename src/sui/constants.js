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

/**
 * A known Sui network together with the endpoints the wallet talks to by default.
 *
 * @typedef {Object} MultiChainNetworkEntry
 * @property {string} chainIdentifier - The four-byte genesis checkpoint digest prefix that names the network.
 * @property {string} fullnodeUrl - The JSON-RPC endpoint of a public full node for the network.
 * @property {string} [faucetUrl] - The faucet endpoint, present only on devnet and testnet.
 */

/**
 * The sponsor endpoints that a wallet may fall back to when no custom gas station is configured.
 *
 * @typedef {Object} BundlerUrlDefaults
 * @property {string} primary - The gas station endpoint tried first for every sponsored transaction.
 * @property {string[]} fallbacks - Additional gas station endpoints tried in order when the primary one rejects a request.
 */

/**
 * The coin type of the native SUI token.
 *
 * @type {string}
 */
export const SUI_COIN_TYPE = '0x2::sui::SUI'

/**
 * The number of MIST that make up one SUI.
 *
 * @type {bigint}
 */
export const MIST_PER_SUI = 1_000_000_000n

/**
 * The smallest gas budget, in MIST, that validators accept for a programmable transaction block.
 *
 * @type {bigint}
 */
export const MIN_GAS_BUDGET = 2_000_000n

/**
 * The derivation path template for ed25519 keys under the Sui coin type (784).
 *
 * @type {string}
 */
export const SUI_DERIVATION_PREFIX = "m/44'/784'"

/**
 * The networks that the multi-chain router knows how to reach without extra configuration.
 *
 * @type {Record<string, MultiChainNetworkEntry>}
 */
export const KNOWN_NETWORKS = Object.freeze({
  mainnet: { chainIdentifier: '35834a8a', fullnodeUrl: 'https://fullnode.mainnet.sui.io:443' },
  testnet: { chainIdentifier: '4c78adac', fullnodeUrl: 'https://fullnode.testnet.sui.io:443', faucetUrl: 'https://faucet.testnet.sui.io' },
  devnet: { chainIdentifier: 'aba3e445', fullnodeUrl: 'https://fullnode.devnet.sui.io:443', faucetUrl: 'https://faucet.devnet.sui.io' }
})

/**
 * Placeholder sponsor endpoints used by the gas station client when the caller passes none.
 *
 * @type {BundlerUrlDefaults}
 */
export const DEFAULT_SPONSOR_ENDPOINTS = Object.freeze({
  primary: 'http://localhost:9527/v1/sponsor',
  fallbacks: []
})

/**
 * Builds the full derivation path of an account from its index.
 *
 * @param {number} [accountIndex] - The hardened account index inside the Sui coin type (default: 0).
 * @param {number} [addressIndex] - The hardened address index inside the account (default: 0).
 * @returns {string} A slip-0010 path such as `m/44'/784'/0'/0'/0'`.
 */
export function buildDerivationPath (accountIndex = 0, addressIndex = 0) {
  return `${SUI_DERIVATION_PREFIX}/${accountIndex}'/0'/${addressIndex}'`
}

/**
 * Converts a decimal SUI amount into MIST, rounding toward zero.
 *
 * @param {number} amount - The amount expressed in whole SUI, possibly with a fractional part.
 * @param {number} [decimals] - How many fractional digits the token uses (default: 9).
 * @returns {bigint} The same amount expressed in the token's base unit.
 */
export function toBaseUnits (amount, decimals = 9) {
  const [whole, fraction = ''] = String(amount).split('.')
  const padded = (fraction + '0'.repeat(decimals)).slice(0, decimals)
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(padded || '0')
}

/**
 * Picks the network entry for a short network name.
 *
 * @param {string} [name] - The short name of the network, as used in the wallet configuration (default: 'mainnet').
 * @returns {MultiChainNetworkEntry | undefined} The matching entry, or undefined for a network the wallet does not know.
 */
export function getKnownNetwork (name = 'mainnet') {
  return KNOWN_NETWORKS[name]
}
