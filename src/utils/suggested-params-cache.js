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

import { SUGGESTED_PARAMS_TTL, TRANSACTION_LIMITS } from '../constants.js'

/** @typedef {import('algosdk').SuggestedParams} SuggestedParams */
/** @typedef {import('../providers/algod-client.js').default} AlgodClient */

/**
 * Freshness and fee-mode settings for the suggested-parameters cache.
 *
 * @typedef {Object} ParamsCacheOptions
 * @property {number} [ttl] - Milliseconds a fetched set of parameters is reused (default: 4_000).
 * @property {number} [validityRounds] - How many rounds after the current one a new transaction stays valid (default: 50).
 * @property {boolean} [flatFee] - Whether fees are set explicitly instead of computed per byte (default: true).
 */

/**
 * A set of suggested parameters remembered together with the moment it was fetched.
 *
 * @typedef {Object} ParamsEntry
 * @property {import("algosdk").SuggestedParams} params - The parameters returned by the node.
 * @property {number} fetchedAt - The unix timestamp, in milliseconds, of the fetch.
 */

/**
 * Counters that show how well the cache spares the node from repeated requests.
 *
 * @typedef {Object} CacheStatistics
 * @property {number} hits - How many lookups were answered from memory.
 * @property {number} misses - How many lookups had to ask the node.
 */

/**
 * Keeps the node's suggested transaction parameters in memory for a few seconds, so building a group
 * of transactions doesn't hit the node once per transaction.
 * Reference: [BIP-84](https://github.com/bitcoin/bips/blob/master/bip-0084.mediawiki)
 */
export default class SuggestedParamsCache {
  /**
   * Creates an empty cache bound to a node client.
   *
   * @param {AlgodClient} algod - The client used to refresh the parameters.
   * @param {ParamsCacheOptions} [options] - Tuning for freshness and validity windows.
   */
  constructor (algod, options = {}) {
    /** @private */

    this._algod = algod

    /**
     * The validated tuning values of this cache.
     *
     * @protected
     * @type {ParamsCacheOptions}
     */
    this._options = options

    /**
     * The last parameters fetched from the node together with their age.
     *
     * @protected
     * @type {ParamsEntry | null}
     */
    this._entry = null

    /**
     * An in-flight refresh shared by concurrent callers, so a burst of lookups makes a single request.
     *
     * @protected
     * @type {Promise<SuggestedParams> | undefined}
     */
    this._refreshing = undefined

    /**
     * Running totals of cache hits and misses, reset by {@link clear}.
     *
     * @protected
     */
    this._stats = { hits: 0, misses: 0 }

    /**
     * The round reported by the most recent refresh; used to detect a node that has stopped advancing.
     *
     * @protected
     * @type {bigint | undefined}
     */
    this._lastSeenRound = undefined
  }

  /**
   * The hit and miss counters collected since the cache was created or cleared.
   *
   * @type {{ hits: number, misses: number }}
   */
  get stats () {
    return { ...this._stats }
  }

  /**
   * Returns suggested parameters, refreshing them only if the cached copy has expired.
   *
   * @returns {Promise<SuggestedParams>} Parameters with the first and last valid rounds already applied.
   */
  async get () {
    const ttl = this._options.ttl ?? SUGGESTED_PARAMS_TTL

    if (this._entry && Date.now() - this._entry.fetchedAt < ttl) {
      this._stats.hits++
      return this._withWindow(this._entry.params)
    }

    this._stats.misses++

    if (!this._refreshing) {
      this._refreshing = this._algod._client.getTransactionParams().do().finally(() => {
        this._refreshing = undefined
      })
    }

    const params = await this._refreshing
    this._entry = { params, fetchedAt: Date.now() }
    this._lastSeenRound = BigInt(params.firstValid)

    return this._withWindow(params)
  }

  /**
   * Drops the cached parameters and the statistics.
   *
   * @returns {void}
   */
  clear () {
    this._entry = undefined
    this._stats = { hits: 0, misses: 0 }
  }

  /**
   * Applies the configured validity window and fee mode to a copy of the parameters.
   *
   * @protected
   * @param {SuggestedParams} params - The parameters as received from the node.
   * @returns {SuggestedParams} A copy with the last valid round and the flat-fee flag set.
   */
  _withWindow (params) {
    const span = Math.min(this._options.validityRounds ?? 50, TRANSACTION_LIMITS.maxValidityWindow)
    const firstValid = BigInt(params.firstValid)

    return {
      ...params,
      firstValid,
      lastValid: firstValid + BigInt(span),
      flatFee: this._options.flatFee ?? true
    }
  }
}
