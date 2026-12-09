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

import { AssetNotFoundError } from '../errors.js'

/** @typedef {import('../providers/blockfrost-client.js').default} BlockfrostClient */

/**
 * The two halves of a native asset unit.
 *
 * @typedef {Object} AssetUnit
 * @property {string} policyId - The 56-character hex hash of the minting policy.
 * @property {string} assetNameHex - The hex encoded asset name, up to 64 characters.
 */

/**
 * The display information of a native asset, merged from the token registry and cip-68 reference datums.
 *
 * @typedef {Object} NativeAssetInfo
 * @property {AssetUnit} unit - The policy id and asset name of the asset.
 * @property {string} ticker - The short symbol of the asset.
 * @property {number} decimals - The number of decimals used for display.
 * @property {bigint} supply - The quantity currently in circulation.
 */

/**
 * The minting history of a policy.
 *
 * @typedef {Object} PolicyMintSummary
 * @property {string} policyId - The minting policy the summary describes.
 * @property {number} assetCount - How many distinct asset names the policy has minted.
 * @property {boolean} locked - Whether the policy can no longer mint, judging by its time lock.
 */

/**
 * The ticker and decimals used for an asset the registry knows nothing about.
 *
 * @typedef {Object} AssetDisplayFallback
 * @property {string} ticker - The placeholder ticker.
 * @property {number} decimals - The decimals assumed for raw quantities.
 */

/**
 * The display values used when an asset has no registry entry.
 *
 * @type {AssetDisplayFallback}
 */
export const UNKNOWN_ASSET_DISPLAY = { ticker: '???', decimals: 0 }

/**
 * Splits an asset unit string into its policy id and asset name.
 *
 * @param {string} unit - The concatenated policy id and hex asset name.
 * @returns {AssetUnit} The two parts of the unit.
 */
export function splitUnit (unit) {
  return { policyId: unit.slice(0, 56), assetNameHex: unit.slice(56) }
}

export default class NativeAssetRegistry {
  /**
   * Creates a registry that resolves native-asset display information.
   *
   * @param {BlockfrostClient} provider - The client used for `/assets` requests.
   */
  constructor (provider) {
    /**
     * The provider asset data is read from.
     *
     * @protected
     * @type {BlockfrostClient}
     */
    this._provider = provider

    /**
     * The asset information already resolved, keyed by unit.
     *
     * @protected
     * @type {Map<string, NativeAssetInfo>}
     */
    this._assets = new Map()

    /**
     * The policy summaries already resolved, keyed by policy id.
     *
     * @protected
     * @type {Map<string, PolicyMintSummary>}
     */
    this._policies = new Map()

    /**
     * The display fallback for unregistered assets.
     *
     * @protected
     * @type {AssetDisplayFallback}
     */
    this._fallback = UNKNOWN_ASSET_DISPLAY

    /**
     * The asset most recently resolved; balance screens often ask for the same one repeatedly.
     *
     * @protected
     * @type {NativeAssetInfo | undefined}
     */
    this._lastAsset = undefined

    /**
     * The policy most recently summarised.
     *
     * @protected
     * @type {PolicyMintSummary | undefined}
     */
    this._lastPolicy = undefined
  }

  /**
   * Returns the display information of a native asset.
   *
   * @param {string} unit - The policy id followed by the hex asset name.
   * @returns {Promise<NativeAssetInfo>} The ticker, decimals and supply of the asset.
   * @throws {AssetNotFoundError} If no asset with this unit has ever been minted.
   */
  async get (unit) {
    if (this._lastAsset && this._lastAsset.unit.policyId + this._lastAsset.unit.assetNameHex === unit) {
      return this._lastAsset
    }

    let info = this._assets.get(unit)

    if (!info) {
      const raw = await this._provider.get(`/assets/${unit}`)

      if (!raw) {
        throw new AssetNotFoundError(unit)
      }

      info = {
        unit: splitUnit(unit),
        ticker: raw.metadata?.ticker ?? this._fallback.ticker,
        decimals: raw.metadata?.decimals ?? this._fallback.decimals,
        supply: BigInt(raw.quantity)
      }

      this._assets.set(unit, info)
    }

    this._lastAsset = info

    return info
  }

  /**
   * Summarises what a minting policy has produced.
   *
   * @param {string} policyId - The minting policy hash.
   * @param {number} [currentSlot] - The slot to compare the policy time lock with (default: 0).
   * @returns {Promise<PolicyMintSummary>} The asset count and lock state of the policy.
   */
  async getPolicy (policyId, currentSlot = 0) {
    if (!this._policies.has(policyId)) {
      const assets = await this._provider.getAll(`/assets/policy/${policyId}`)
      const script = await this._provider.get(`/scripts/${policyId}/json`)
      const lockSlot = script?.json?.scripts?.find((s) => s.type === 'before')?.slot

      this._policies.set(policyId, { policyId, assetCount: assets.length, locked: lockSlot !== undefined && currentSlot > lockSlot })
    }

    this._lastPolicy = this._policies.get(policyId)

    return this._lastPolicy
  }
}
