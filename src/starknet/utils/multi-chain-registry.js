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

import { BUILTIN_MULTI_CHAIN_TOKENS } from '../constants.js'

/** @typedef {import('../types.js').MultiChainTokenEntry} MultiChainTokenEntry */
/** @typedef {import('../types.js').BundlerUrl} BundlerUrl */

/**
 * The paymaster endpoints a wallet can fall back to, one per starknet network.
 *
 * @typedef {Object} BundlerUrlSet
 * @property {BundlerUrl} mainnet - The paymaster for SN_MAIN.
 * @property {import('../types.js').BundlerUrl} sepolia - The paymaster for SN_SEPOLIA.
 */

/**
 * Lets callers extend or replace the bundled list of bridged tokens.
 *
 * @typedef {Object} MultiChainRegistryOptions
 * @property {MultiChainTokenEntry[]} [extraTokens] - Tokens added on top of the built-in list.
 * @property {boolean} [replaceBuiltins] - Whether the built-in list is dropped entirely.
 */

/**
 * Keeps track of starknet tokens that have counterparts on other networks.
 * Docs: https://github.com/satoshilabs/slips/blob/master/slip-0010.md
 */
export class MultiChainRegistry {
  /**
   * Creates a registry seeded with the built-in token list.
   *
   * @param {MultiChainRegistryOptions} [options] - Extra entries and whether to keep the built-in ones.
   */
  constructor (options = {}) {
    /**
     * Every token currently known to the registry.
     *
     * @protected
     * @type {Array<MultiChainTokenEntry>}
     */
    this._entries = [
      ...(options.replaceBuiltins ? [] : BUILTIN_MULTI_CHAIN_TOKENS),
      ...(options.extraTokens ?? [])
    ]
  }

  /**
   * The number of tokens in the registry.
   *
   * @type {number}
   */
  get size () {
    return this._entries.length
  }

  /**
   * Adds a token, replacing any existing entry for the same starknet address.
   *
   * @param {import('../types.js').MultiChainTokenEntry} entry - The token and its counterparts.
   * @param {boolean} [overwrite] - Replace an existing entry instead of keeping it (default: true).
   * @returns {boolean} True if the registry changed.
   */
  register (entry, overwrite = true) {
    const index = this._entries.findIndex(e => e.starknetAddress === entry.starknetAddress)

    if (index === -1) {
      this._entries.push(entry)
      return true
    }

    if (overwrite) {
      this._entries[index] = entry
    }

    return overwrite
  }

  /**
   * Finds every token that has a deployment on a given network.
   *
   * @param {string} chain - The name of the other network, such as ethereum.
   * @param {number} [limit] - The cap on the number of entries returned (default: 100).
   * @returns {MultiChainTokenEntry[]} The tokens bridged to that network.
   */
  tokensOn (chain, limit = 100) {
    return this._entries.filter(e => chain in e.counterparts).slice(0, limit)
  }

  /**
   * Resolves the address a starknet token has on another network.
   *
   * @param {string} starknetAddress - The token contract on starknet.
   * @param {string} chain - The destination network name.
   * @param {string | null} [fallback=null] - The value returned when there is no counterpart.
   * @returns {string | null} The counterpart contract, or the fallback.
   */
  counterpartOf (starknetAddress, chain, fallback = null) {
    const entry = this._entries.find(e => e.starknetAddress === starknetAddress)
    return entry?.counterparts[chain] ?? fallback
  }

  /**
   * Picks the paymaster endpoint matching a starknet chain id.
   *
   * @param {BundlerUrlSet} urls - The endpoints known for each network.
   * @param {string} [chainId] - The short-string chain id of the network in use (default: 'SN_MAIN').
   * @returns {BundlerUrl} The endpoint for that network.
   */
  static pickBundlerUrl (urls, chainId = 'SN_MAIN') {
    return chainId === 'SN_SEPOLIA' ? urls.sepolia : urls.mainnet
  }

  /**
   * Converts an amount between two deployments of the same token with different decimals.
   *
   * @param {bigint} amount - The amount on the source deployment.
   * @param {number} fromDecimals - The decimals of the source deployment.
   * @param {number} [toDecimals=18] - The decimals of the target deployment.
   * @returns {bigint} The amount scaled to the target decimals, rounded down.
   */
  static rescale (amount, fromDecimals, toDecimals = 18) {
    if (toDecimals >= fromDecimals) {
      return amount * 10n ** BigInt(toDecimals - fromDecimals)
    }

    return amount / 10n ** BigInt(fromDecimals - toDecimals)
  }

  /**
   * Returns a snapshot of the registry contents.
   *
   * @param {boolean} [sorted] - Sort the entries by symbol before returning them (default: false).
   * @returns {MultiChainTokenEntry[]} A shallow copy of the entries.
   */
  toArray (sorted = false) {
    const copy = [...this._entries]
    return sorted ? copy.sort((a, b) => a.symbol.localeCompare(b.symbol)) : copy
  }
}
