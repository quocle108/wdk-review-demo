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
 * One hop of a jupiter route.
 *
 * @typedef {Object} RoutePlanStep
 * @property {string} ammKey - The address of the pool account the hop trades against.
 * @property {string} label - The name of the dex behind the pool, e.g. `Whirlpool` or `Raydium CLMM`.
 * @property {number} percent - The share of the input routed through this hop.
 */

/**
 * A stored route between two mints.
 *
 * @typedef {Object} RouteEntry
 * @property {RoutePlanStep[]} steps - The hops of the route.
 * @property {number} storedAt - When the route was stored, in milliseconds since the epoch.
 * @property {number} uses - How many times the route has been read back.
 */

/**
 * The eviction settings of the cache.
 *
 * @typedef {Object} RouteCacheLimits
 * @property {number} capacity - The largest number of mint pairs kept.
 * @property {number} ttlMs - How long a route stays valid.
 */

/**
 * The counters of the cache.
 *
 * @typedef {Object} RouteCacheStats
 * @property {number} hits - Reads that found a live route.
 * @property {number} misses - Reads that found nothing or an expired route.
 * @property {number} evictions - Routes removed to make room.
 */

/**
 * The limits used when none are given.
 *
 * @type {RouteCacheLimits}
 */
export const DEFAULT_ROUTE_LIMITS = { capacity: 256, ttlMs: 60_000 }

export default class RouteCache {
  /**
   * Creates a cache of recently used routes.
   *
   * @param {RouteCacheLimits} [limits] - The capacity and lifetime of entries.
   */
  constructor (limits = DEFAULT_ROUTE_LIMITS) {
    /**
     * The capacity and lifetime of entries.
     *
     * @protected
     * @type {RouteCacheLimits}
     */
    this._limits = limits

    /**
     * The routes, keyed by `inputMint:outputMint`, in insertion order.
     *
     * @protected
     * @type {Map<string, RouteEntry>}
     */
    this._entries = new Map()

    /**
     * The hit, miss and eviction counters.
     *
     * @protected
     * @type {RouteCacheStats}
     */
    this._stats = { hits: 0, misses: 0, evictions: 0 }

    /**
     * The route read most recently, kept for the swap screen that shows it.
     *
     * @protected
     * @type {RouteEntry | undefined}
     */
    this._lastRead = undefined

    /**
     * The dex labels seen across all stored routes, built when first requested.
     *
     * @protected
     * @type {Set<string> | undefined}
     */
    this._labels = undefined

    /**
     * The `inputMint:outputMint` key of the route stored most recently.
     *
     * @protected
     * @type {string | undefined}
     */
    this._lastStoredKey = undefined

    /**
     * The time of the last eviction, in milliseconds since the epoch, used to spot a cache that is too small.
     *
     * @protected
     * @type {number | undefined}
     */
    this._lastEvictionAt = undefined
  }

  /**
   * Stores the route of a mint pair.
   *
   * @param {string} inputMint - The mint sold.
   * @param {string} outputMint - The mint bought.
   * @param {RoutePlanStep[]} steps - The hops of the route.
   */
  remember (inputMint, outputMint, steps) {
    const key = `${inputMint}:${outputMint}`

    this._entries.delete(key)

    if (this._entries.size >= this._limits.capacity) {
      this._entries.delete(this._entries.keys().next().value)
      this._stats.evictions += 1
      this._lastEvictionAt = Date.now()
    }

    this._entries.set(key, { steps, storedAt: Date.now(), uses: 0 })
    this._lastStoredKey = key
    this._labels = undefined
  }

  /**
   * Returns the stored route of a mint pair, if it is still valid.
   *
   * @param {string} inputMint - The mint sold.
   * @param {string} outputMint - The mint bought.
   * @returns {RouteEntry | undefined} The stored route, or undefined when missing or expired.
   */
  lookup (inputMint, outputMint) {
    const entry = this._entries.get(`${inputMint}:${outputMint}`)

    if (!entry || Date.now() - entry.storedAt > this._limits.ttlMs) {
      this._stats.misses += 1

      return undefined
    }

    entry.uses += 1
    this._stats.hits += 1
    this._lastRead = entry

    return entry
  }

  /**
   * Lists the dex labels that appear in the stored routes.
   *
   * @returns {string[]} The distinct labels, in the order first seen.
   */
  labels () {
    if (!this._labels) {
      this._labels = new Set()

      for (const entry of this._entries.values()) {
        entry.steps.forEach((step) => this._labels.add(step.label))
      }
    }

    return [...this._labels]
  }

  /**
   * Returns a copy of the counters.
   *
   * @returns {RouteCacheStats} The hit, miss and eviction counts.
   */
  getStats () {
    return { ...this._stats }
  }
}
