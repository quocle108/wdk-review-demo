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

import { UnknownTokenError } from './errors.js'

/** @typedef {import('./providers/rpc-client.js').default} NearRpcClient */

/**
 * The metadata a nep-148 fungible token reports through `ft_metadata`.
 *
 * @typedef {Object} FungibleTokenMetadata
 * @property {string} spec - The metadata standard version, e.g. `ft-1.0.0`.
 * @property {string} name - The human readable token name.
 * @property {string} symbol - The ticker shown next to amounts.
 * @property {number} decimals - The number of decimals used to format raw amounts.
 * @property {string | undefined} icon - A data url with the token logo, when the contract provides one.
 */

/**
 * A known token pinned in the registry so that common lookups skip the rpc call.
 *
 * @typedef {Object} PinnedToken
 * @property {string} contractId - The account id of the token contract.
 * @property {string} symbol - The ticker of the token.
 * @property {number} decimals - The decimals of the token.
 */

/**
 * The hit and miss counters of the registry.
 *
 * @typedef {Object} MetadataLookupStats
 * @property {number} hits - Lookups answered from memory.
 * @property {number} misses - Lookups that needed a view call.
 */

/**
 * The usdt token deployed on near mainnet.
 *
 * @type {PinnedToken}
 */
export const USDT_MAINNET = { contractId: 'usdt.tether-token.near', symbol: 'USDt', decimals: 6 }

/**
 * The wrapped near token used by most defi contracts.
 *
 * @type {PinnedToken}
 */
export const WRAPPED_NEAR = { contractId: 'wrap.near', symbol: 'wNEAR', decimals: 24 }

export default class TokenMetadataRegistry {
  /**
   * Creates a registry that resolves and remembers token metadata.
   *
   * @param {NearRpcClient} client - The rpc client used for `ft_metadata` view calls.
   * @param {PinnedToken[]} [pinned] - Tokens whose symbol and decimals are known in advance.
   */
  constructor (client, pinned = [USDT_MAINNET, WRAPPED_NEAR]) {
    /**
     * The client used for view calls.
     *
     * @protected
     * @type {NearRpcClient}
     */
    this._client = client

    /**
     * The metadata already resolved, keyed by contract id.
     *
     * @protected
     * @type {Map<string, FungibleTokenMetadata>}
     */
    this._entries = new Map()

    /**
     * The pinned tokens keyed by contract id.
     *
     * @protected
     * @type {Map<string, PinnedToken>}
     */
    this._pinned = new Map(pinned.map((token) => [token.contractId, token]))

    /**
     * The lookup counters.
     *
     * @protected
     * @type {MetadataLookupStats}
     */
    this._stats = { hits: 0, misses: 0 }

    /**
     * The metadata of the token most recently looked up, kept for repeated formatting of the same asset.
     *
     * @protected
     * @type {FungibleTokenMetadata | undefined}
     */
    this._recent = undefined

    /**
     * The contract id of the most recent lookup.
     *
     * @protected
     * @type {string | undefined}
     */
    this._recentContractId = undefined
  }

  /**
   * Returns the metadata of a token, calling the contract only the first time.
   *
   * @param {string} contractId - The token contract to describe.
   * @returns {Promise<FungibleTokenMetadata>} The name, symbol, decimals and icon of the token.
   * @throws {UnknownTokenError} If the contract does not implement `ft_metadata`.
   */
  async get (contractId) {
    if (this._recentContractId === contractId) {
      this._stats.hits += 1

      return this._recent
    }

    let metadata = this._entries.get(contractId)

    if (metadata) {
      this._stats.hits += 1
    } else {
      this._stats.misses += 1
      metadata = await this._fetch(contractId)
      this._entries.set(contractId, metadata)
    }

    this._recent = metadata
    this._recentContractId = contractId

    return metadata
  }

  /**
   * Returns the decimals of a token, using the pinned list when possible.
   *
   * @param {string} contractId - The token contract.
   * @returns {Promise<number>} How many decimals the raw amounts of the token carry.
   */
  async getDecimals (contractId) {
    const pinned = this._pinned.get(contractId)

    return pinned ? pinned.decimals : (await this.get(contractId)).decimals
  }

  /**
   * Formats a raw token amount for display.
   *
   * @param {string} contractId - The token contract the amount belongs to.
   * @param {bigint} amount - The raw amount in the smallest unit.
   * @param {number} [precision] - The number of fraction digits to keep (default: 4).
   * @returns {Promise<string>} The amount with the decimal point placed and the fraction trimmed.
   */
  async format (contractId, amount, precision = 4) {
    const decimals = await this.getDecimals(contractId)
    const text = amount.toString().padStart(decimals + 1, '0')
    const whole = text.slice(0, text.length - decimals)
    const fraction = text.slice(text.length - decimals).slice(0, precision)

    return fraction ? `${whole}.${fraction}` : whole
  }

  /**
   * Returns the hit and miss counters.
   *
   * @returns {MetadataLookupStats} A copy of the lookup counters.
   */
  getStats () {
    return { ...this._stats }
  }

  /** @private */
  async _fetch (contractId) {
    try {
      const result = await this._client.query({
        request_type: 'call_function',
        finality: 'final',
        account_id: contractId,
        method_name: 'ft_metadata',
        args_base64: 'e30='
      })
      const raw = JSON.parse(Buffer.from(result.result).toString())

      return { spec: raw.spec, name: raw.name, symbol: raw.symbol, decimals: raw.decimals, icon: raw.icon ?? undefined }
    } catch {
      throw new UnknownTokenError(contractId)
    }
  }
}
