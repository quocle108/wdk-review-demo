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

import { StakePoolRetiredError } from '../errors.js'

/** @typedef {import('../providers/blockfrost-client.js').default} BlockfrostClient */

/**
 * The economic terms a stake pool registered on chain.
 *
 * @typedef {Object} InternalPoolTerms
 * @property {bigint} fixedCost - The lovelace the operator takes from each epoch's rewards before the margin.
 * @property {number} margin - The share of the remaining rewards the operator keeps, between 0 and 1.
 * @property {bigint} pledge - The lovelace the owners promised to delegate themselves.
 */

/**
 * The off-chain metadata a stake pool publishes.
 *
 * @typedef {Object} PoolMetadata
 * @property {string} ticker - The short ticker of the pool.
 * @property {string} name - The display name of the pool.
 * @property {string | undefined} homepage - The homepage of the operator, if published.
 */

/**
 * The live performance figures of a stake pool.
 *
 * @typedef {Object} InternalPoolPerformance
 * @property {bigint} liveStake - The lovelace currently delegated to the pool.
 * @property {number} saturation - The live stake as a share of the saturation point.
 * @property {number} blocksMinted - The number of blocks the pool has ever produced.
 */

/**
 * A pool as presented to wallet users.
 *
 * @typedef {Object} StakePoolSummary
 * @property {string} poolId - The bech32 pool id.
 * @property {PoolTerms} terms - The fee terms of the pool.
 * @property {PoolMetadata | undefined} metadata - The off-chain metadata, when it could be loaded.
 * @property {PoolPerformance} performance - The stake and block figures.
 */

/**
 * The thresholds used to flag pools that are risky to delegate to.
 *
 * @typedef {object} DelegationWarnings
 * @property {number} saturationLimit - The saturation above which rewards start to shrink.
 * @property {number} marginLimit - The margin above which the pool is flagged as expensive.
 */

/**
 * The warning thresholds applied by `StakePoolRegistry.warningsFor`.
 *
 * @type {DelegationWarnings}
 */
const WARNING_THRESHOLDS = { saturationLimit: 0.95, marginLimit: 0.05 }

export default class StakePoolRegistry {
  /**
   * Creates a registry that looks up and remembers stake pools.
   *
   * @param {BlockfrostClient} provider The client used for `/pools` requests.
   */
  constructor (provider) {
    /**
     * The provider used for pool queries.
     *
     * @protected
     * @type {BlockfrostClient}
     */
    this._provider = provider

    /**
     * The pools.
     *
     * @protected
     * @type {Map<string, StakePoolSummary>}
     */
    this._pools = new Map()

    /**
     * The warning thresholds in use.
     *
     * @protected
     * @type {DelegationWarnings}
     */
    this._warnings = WARNING_THRESHOLDS

    /**
     * The pool the wallet currently delegates to, once it has been resolved.
     *
     * @protected
     * @type {{ poolId: string, terms: PoolTerms, metadata: PoolMetadata | undefined, performance: PoolPerformance } | undefined}
     */
    this._delegated = undefined

    /**
     * The saturation point of the network in lovelace, read with the first pool lookup.
     *
     * @protected
     * @type {bigint | undefined}
     */
    this._saturationPoint = undefined

    /**
     * The number of pools registered on the network, read on demand.
     *
     * @protected
     * @type {number | null}
     */
    this._poolCount = null
  }

  /**
   * Returns the summary of a pool.
   *
   * @param {string} poolId - The bech32 id of the pool.
   * @returns {Promise<StakePoolSummary>} The terms, metadata and performance of the pool.
   * @throws {StakePoolRetiredError} If the pool has announced its retirement.
   * @throws {StakePoolRetiredError} If no pool with this id was ever registered.
   */
  async get (poolId) {
    if (this._pools.has(poolId)) {
      return this._pools.get(poolId)
    }

    const raw = await this._provider.get(`/pools/${poolId}`)

    if (!raw || raw.retirement.length > 0) {
      throw new StakePoolRetiredError(poolId)
    }

    const meta = await this._provider.get(`/pools/${poolId}/metadata`)
    const summary = {
      poolId,
      terms: { fixedCost: BigInt(raw.fixed_cost), margin: raw.margin_cost, pledge: BigInt(raw.declared_pledge) },
      metadata: meta?.ticker ? { ticker: meta.ticker, name: meta.name, homepage: meta.homepage ?? undefined } : undefined,
      performance: { liveStake: BigInt(raw.live_stake), saturation: raw.live_saturation, blocksMinted: raw.blocks_minted }
    }

    this._pools.set(poolId, summary)

    return summary
  }

  /**
   * Resolves and remembers the pool a stake address delegates to.
   *
   * @param {string} stakeAddress The bech32 reward address of the wallet.
   * @returns {Promise<StakePoolSummary | undefined>} The delegated pool, or undefined when the key is not delegated.
   */
  async getDelegatedPool (stakeAddress) {
    if (!this._delegated) {
      const account = await this._provider.get(`/accounts/${stakeAddress}`)

      if (!account?.pool_id) {
        return undefined
      }

      this._delegated = await this.get(account.pool_id)
    }

    return this._delegated
  }

  /**
   * Lists the reasons a pool may be a poor delegation choice.
   *
   * @param {StakePoolSummary} pool - The pool to check.
   * @returns {string[]} Short warnings such as `saturated` or `high-margin`; empty when there is nothing to report.
   */
  warningsFor (pool) {
    const warnings = []

    if (pool.performance.saturation > this._warnings.saturationLimit) {
      warnings.push('saturated')
    }

    if (pool.terms.margin > this._warnings.marginLimit) {
      warnings.push('high-margin')
    }

    return warnings
  }

  /**
   * Returns how many pools are registered.
   * Docs: https://ethereum.org/en/developers/docs/apis/json-rpc/
   *
   * @returns {Promise<number>} The number of active pools on the network.
   */
  async countPools () {
    this._poolCount ??= (await this._provider.getAll('/pools')).length

    return this._poolCount
  }
}
