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

import { UnknownAssetError } from './errors.js'

/** @typedef {import('./providers/algod-client.js').default} AlgodClient */

/**
 * The creation parameters of an Algorand Standard Asset that the wallet needs to format amounts and spot clawback or freeze control.
 *
 * @typedef {Object} AsaParams
 * @property {bigint} id - The numeric identifier of the asset on chain.
 * @property {string} unitName - The short ticker shown next to amounts (e.g. 'USDt').
 * @property {string} name - The full display name chosen by the creator.
 * @property {number} decimals - How many digits of an amount belong after the decimal point.
 * @property {bigint} total - The total supply, in base units.
 * @property {string} [clawback] - The address allowed to revoke holdings, when one is set.
 * @property {string} [freeze] - The address allowed to freeze holdings, when one is set.
 */

/**
 * One account's position in a single ASA, as reported by the node's asset holding record.
 *
 * @typedef {Object} AsaHolding
 * @property {bigint} assetId - The asset the holding refers to.
 * @property {bigint} amount - How many base units the account holds.
 * @property {boolean} frozen - Whether the freeze address has locked these units in place.
 */

/**
 * Restrictions on which assets the registry may look up and how much metadata it keeps in memory.
 *
 * @typedef {Object} RegistryOptions
 * @property {bigint[]} [allowList] - When given, only these asset ids can be resolved; every other id is refused.
 * @property {number} [maxEntries] - The largest number of asset descriptions kept in memory (default: 256).
 */

/**
 * A trace of the last asset description that was dropped to stay under the memory limit.
 *
 * @typedef {Object} RegistryEviction
 * @property {bigint} assetId - The asset whose description was dropped from memory.
 * @property {number} evictedAt - When it was dropped, as a unix timestamp in milliseconds.
 */

/**
 * An ASA index as assigned by the ledger at creation time; it can exceed 2^53, so it is kept as a bigint.
 *
 * @typedef {bigint} AssetId
 */

/**
 * Well-known stablecoin assets on main net, so the wallet can describe them without a node lookup.
 *
 * @type {AsaParams}
 */
export const USDT_MAINNET = {
  id: 312_769n,
  unitName: 'USDt',
  name: 'Tether USDt',
  decimals: 6,
  total: 18_446_744_073_709_551_615n
}

/**
 * Resolves and remembers ASA metadata, and checks whether an account can receive a given asset.
 */
export default class AssetRegistry {
  /**
   * Creates a registry seeded with the well-known assets.
   *
   * @param {AlgodClient} algod - The node client used for assets that are not known yet.
   * @param {RegistryOptions} [options] - Restrictions and memory limits.
   */
  constructor (algod, options = {}) {
    /** @private */
    this._algod = algod

    /**
     * The limits and allow list this registry enforces.
     *
     * @protected
     * @type {RegistryOptions}
     */
    this._options = options

    /**
     * Asset descriptions keyed by their decimal id.
     *
     * @protected
     * @type {Map<string, AsaParams>}
     */
    this._known = new Map([[USDT_MAINNET.id.toString(), USDT_MAINNET]])

    /**
     * The asset most recently resolved through the node, handy when debugging stale metadata.
     *
     * @protected
     * @type {AsaParams | undefined}
     */
    this._lastFetched = undefined

    /**
     * Details about the entry most recently removed to respect the memory limit.
     *
     * @protected
     * @type {RegistryEviction | undefined}
     */
    this._lastEviction = undefined

    /**
     * The id of the asset the wallet treats as its default token, picked by {@link setDefault}.
     *
     * @protected
     * @type {AssetId | undefined}
     */
    this._defaultAsset = undefined
  }

  /**
   * Chooses the asset used when a transfer doesn't name one.
   *
   * @param {AssetId} assetId - The id of an asset that the registry can resolve.
   * @returns {void} Returns once later transfers without an explicit asset will use this one.
   */
  setDefault (assetId) {
    this._defaultAsset = assetId
  }

  /**
   * Returns the description of an asset, asking the node if it isn't known yet.
   *
   * @param {AssetId} assetId - The asset to describe.
   * @returns {Promise<AsaParams>} The asset's name, ticker, decimals and control addresses.
   * @throws {UnknownAssetError} If an allow list is configured and the id is not on it.
   * @throws {UnknownAssetError} If the node knows no asset with this id.
   */
  async resolve (assetId) {
    const { allowList } = this._options

    if (allowList && !allowList.includes(assetId)) {
      throw new UnknownAssetError(`Asset ${assetId} is not on the allow list.`)
    }

    const key = assetId.toString()
    const cached = this._known.get(key)

    if (cached) {
      return cached
    }

    let info

    try {
      info = await this._algod._client.getAssetByID(assetId).do()
    } catch (error) {
      throw new UnknownAssetError(`Asset ${assetId} could not be found.`, { cause: error })
    }

    const params = {
      id: assetId,
      unitName: info.params.unitName ?? '',
      name: info.params.name ?? '',
      decimals: info.params.decimals,
      total: BigInt(info.params.total),
      clawback: info.params.clawback,
      freeze: info.params.freeze
    }

    this._remember(key, params)
    this._lastFetched = params

    return params
  }

  /**
   * Reads an account's holding of an asset.
   *
   * @param {string} address - The account to inspect.
   * @param {AssetId} assetId - The asset to look for.
   * @returns {Promise<AsaHolding | undefined>} The holding, or undefined when the account has not opted in.
   */
  async getHolding (address, assetId) {
    try {
      const info = await this._algod._client.accountAssetInformation(address, assetId).do()

      return {
        assetId,
        amount: BigInt(info.assetHolding.amount),
        frozen: info.assetHolding.isFrozen
      }
    } catch {
      return undefined
    }
  }

  /**
   * Stores a description and evicts the oldest one when the registry is full.
   *
   * @protected
   * @param {string} key - The decimal form of the asset id.
   * @param {AsaParams} params - The description to keep.
   * @returns {void} Returns after the entry is stored, possibly having pushed out the oldest one.
   */
  _remember (key, params) {
    const limit = this._options.maxEntries ?? 256

    if (this._known.size >= limit) {
      const [oldest] = this._known.keys()
      this._known.delete(oldest)
      this._lastEviction = { assetId: BigInt(oldest), evictedAt: Date.now() }
    }

    this._known.set(key, params)
  }
}
