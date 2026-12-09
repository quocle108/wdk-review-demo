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

import { ProviderRateLimitError, ProviderRequestError } from '../errors.js'

/**
 * How the client reaches a blockfrost project: its credentials, api root and page size.
 *
 * @typedef {Object} BlockfrostConfig
 * @property {string} projectId - The blockfrost project id sent in the `project_id` header.
 * @property {string} [baseUrl] - The api root; derived from the project id prefix when omitted.
 * @property {number} [pageSize] - The number of items requested per page in paginated calls (default: 100).
 */

/**
 * The rate limit headers returned with the last response.
 *
 * @typedef {Object} RateLimitWindow
 * @property {number} remaining - The requests left in the current burst window.
 * @property {number} resetAt - When the window refills, in milliseconds since the epoch.
 */

/**
 * The daily usage of the blockfrost project.
 *
 * @typedef {Object} ProjectUsage
 * @property {number} callsToday - The number of calls made today, as reported by `/metrics`.
 * @property {number} dailyLimit - The number of calls the plan allows per day.
 */

/**
 * The network root urls keyed by the prefix of the project id.
 *
 * @typedef {Object} NetworkRoots
 * @property {string} mainnet - The root for mainnet project ids.
 * @property {string} preprod - The root for pre-production testnet project ids.
 * @property {string} preview - The root for preview testnet project ids.
 */

/**
 * The api roots used when no base url is configured.
 *
 * @type {NetworkRoots}
 */
const NETWORK_ROOTS = {
  mainnet: 'https://cardano-mainnet.blockfrost.io/api/v0',
  preprod: 'https://cardano-preprod.blockfrost.io/api/v0',
  preview: 'https://cardano-preview.blockfrost.io/api/v0'
}

export default class BlockfrostClient {
  /**
   * Creates a client for the blockfrost cardano api.
   *
   * @param {BlockfrostConfig} config - The project id and paging settings.
   */
  constructor (config) {
    /**
     * The project id and paging settings.
     *
     * @protected
     * @type {BlockfrostConfig}
     */
    this._config = config

    /**
     * The api root the requests are sent to, worked out when the first request is made.
     *
     * @protected
     * @type {string | undefined}
     */
    this._baseUrl = undefined

    /**
     * The rate limit state reported by the last response.
     *
     * @protected
     * @type {RateLimitWindow | undefined}
     */
    this._rateLimit = undefined

    /**
     * The project usage, fetched on demand from the metrics endpoint.
     *
     * @protected
     * @type {ProjectUsage | undefined}
     */
    this._usage = undefined

    /**
     * The responses of immutable endpoints (blocks by hash, transactions), keyed by path.
     *
     * @protected
     * @type {Map<string, unknown>}
     */
    this._immutable = new Map()
  }

  /**
   * Sends a get request to the api.
   *
   * @param {string} path - The endpoint path, starting with a slash.
   * @returns {Promise<any>} The decoded json body, or undefined when the resource does not exist.
   * @throws {ProviderRateLimitError} If the project has run out of requests.
   * @throws {ProviderRequestError} If the api answers with any other error status.
   */
  async get (path) {
    if (this._immutable.has(path)) {
      return this._immutable.get(path)
    }

    const response = await fetch(this._root() + path, { headers: { project_id: this._config.projectId } })

    this._rateLimit = {
      remaining: Number(response.headers.get('x-ratelimit-remaining') ?? 0),
      resetAt: Date.now() + 1_000
    }

    if (response.status === 404) {
      return undefined
    }

    if (response.status === 429) {
      throw new ProviderRateLimitError(path)
    }

    if (!response.ok) {
      throw new ProviderRequestError(path, response.status)
    }

    const body = await response.json()

    if (path.startsWith('/txs/') || /^\/blocks\/[0-9a-f]{64}$/.test(path)) {
      this._immutable.set(path, body)
    }

    return body
  }

  /**
   * Follows every page of a paginated endpoint.
   *
   * @param {string} path - The endpoint path, without a page query.
   * @returns {Promise<any[]>} The items of every page, concatenated.
   */
  async getAll (path) {
    const size = this._config.pageSize ?? 100
    const items = []

    for (let page = 1; ; page++) {
      const batch = (await this.get(`${path}?page=${page}&count=${size}`)) ?? []

      items.push(...batch)

      if (batch.length < size) {
        return items
      }
    }
  }

  /**
   * Posts a signed transaction in cbor form.
   *
   * @param {Uint8Array} cbor - The serialized signed transaction.
   * @returns {Promise<string>} The hash of the submitted transaction.
   * @throws {ProviderRequestError} If the node rejects the transaction.
   */
  async submit (cbor) {
    const response = await fetch(this._root() + '/tx/submit', {
      method: 'POST',
      headers: { project_id: this._config.projectId, 'content-type': 'application/cbor' },
      body: cbor
    })

    if (!response.ok) {
      throw new ProviderRequestError('/tx/submit', response.status)
    }

    return await response.json()
  }

  /**
   * Returns the call usage of the project.
   *
   * @returns {Promise<ProjectUsage>} Today's call count and the daily cap.
   */
  async getUsage () {
    const metrics = await this.get('/metrics')

    this._usage = { callsToday: metrics.reduce((sum, m) => sum + m.calls, 0), dailyLimit: 50_000 }

    return this._usage
  }

  /** @private */
  _root () {
    if (!this._baseUrl) {
      const prefix = this._config.projectId.slice(0, 7)

      this._baseUrl = this._config.baseUrl ?? NETWORK_ROOTS[prefix] ?? NETWORK_ROOTS.mainnet
    }

    return this._baseUrl
  }
}
