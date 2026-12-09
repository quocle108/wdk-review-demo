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

/** @typedef {import('../providers/jupiter-api-client.js').default} JupiterApiClient */

/**
 * A dex that jupiter can route through.
 *
 * @typedef {Object} DexProgram
 * @property {string} programId - The base58 id of the on-chain program.
 * @property {string} label - The name jupiter uses for the dex in route plans.
 */

/**
 * The filters applied to the dexes a route may use.
 *
 * @typedef {Object} DexFilter
 * @property {string[]} include - Labels a route may use; an empty list allows every dex.
 * @property {string[]} exclude - Labels a route must never use.
 */

/**
 * The health of the market list.
 *
 * @typedef {Object} MarketListStatus
 * @property {number} dexCount - The number of dexes jupiter currently supports.
 * @property {number} refreshedAt - When the list was last downloaded, in milliseconds since the epoch.
 * @property {boolean} degraded - Whether the last refresh failed and an older list is being served.
 */

/**
 * The filter used when the caller does not choose one.
 *
 * @type {DexFilter}
 */
export const OPEN_DEX_FILTER = { include: [], exclude: [] }

/**
 * Turns a dex filter into the query parameters the `/quote` endpoint accepts.
 *
 * @param {DexFilter} filter - The labels to include and exclude.
 * @returns {Record<string, string>} The `dexes` and `excludeDexes` parameters; empty ones are left out.
 */
export function filterToQuery (filter) {
  const query = {}

  if (filter.include.length > 0) {
    query.dexes = filter.include.join(',')
  }

  if (filter.exclude.length > 0) {
    query.excludeDexes = filter.exclude.join(',')
  }

  return query
}

export default class MarketRegistry {
  /**
   * Creates a registry of the dexes jupiter supports.
   *
   * @param {JupiterApiClient} api - The client used for `/program-id-to-label`.
   * @param {DexFilter} [filter] - The dexes routes may and may not use.
   */
  constructor (api, filter = OPEN_DEX_FILTER) {
    /**
     * The client that downloads the list of amm markets jupiter routes through.
     *
     * @protected
     * @type {JupiterApiClient}
     */
    this._api = api

    /**
     * The dexes routes may and may not use.
     *
     * @protected
     * @type {DexFilter}
     */
    this._filter = filter

    /**
     * The supported dexes keyed by program id; downloaded on the first lookup.
     *
     * @protected
     * @type {Map<string, DexProgram> | undefined}
     */
    this._dexes = undefined

    /**
     * The health of the dex list.
     *
     * @protected
     * @type {MarketListStatus | undefined}
     */
    this._status = undefined

    /**
     * The filter last validated against the dex list.
     *
     * @protected
     * @type {DexFilter | undefined}
     */
    this._validatedFilter = undefined

    /**
     * How long, in milliseconds, the dex list is trusted before it is downloaded again.
     *
     * @protected
     * @type {number}
     */
    this._ttl = 6 * 60 * 60 * 1_000
  }

  /**
   * Returns the label of the dex behind a program id.
   *
   * @param {string} programId - The base58 program id.
   * @returns {Promise<string | undefined>} The dex label, or undefined if jupiter does not route through that program.
   */
  async labelOf (programId) {
    const dexes = await this._load()

    return dexes.get(programId)?.label
  }

  /**
   * Returns the dex filter with unknown labels removed.
   *
   * @returns {Promise<DexFilter>} The include and exclude lists, limited to labels jupiter knows.
   */
  async getFilter () {
    if (!this._validatedFilter) {
      const dexes = await this._load()
      const known = new Set([...dexes.values()].map((d) => d.label))

      this._validatedFilter = {
        include: this._filter.include.filter((label) => known.has(label)),
        exclude: this._filter.exclude.filter((label) => known.has(label))
      }
    }

    return this._validatedFilter
  }

  /**
   * Returns the health of the dex list.
   *
   * @returns {MarketListStatus | undefined} The dex count and refresh state, or undefined before the first download.
   */
  getStatus () {
    return this._status
  }

  /** @private */
  async _load () {
    if (this._dexes && Date.now() - this._status.refreshedAt < this._ttl) {
      return this._dexes
    }

    try {
      const labels = await this._api.get('/program-id-to-label', {})

      this._dexes = new Map(Object.entries(labels).map(([programId, label]) => [programId, { programId, label }]))
      this._status = { dexCount: this._dexes.size, refreshedAt: Date.now(), degraded: false }
      this._validatedFilter = undefined
    } catch (error) {
      if (!this._dexes) {
        throw error
      }

      this._status = { ...this._status, degraded: true }
    }

    return this._dexes
  }
}
