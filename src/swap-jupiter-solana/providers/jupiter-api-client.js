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

import { JupiterApiError } from '../errors.js'

/** @typedef {import('@solana/web3.js').VersionedTransaction} VersionedTransaction */
/** @typedef {import('../quotes/quote-manager.js').JupiterQuote} JupiterQuote */

/**
 * Connection settings for the jupiter swap and price http api.
 *
 * @typedef {Object} JupiterApiConfig
 * @property {string} [baseUrl] - The root of the jupiter swap api; the free public endpoint is used when omitted.
 * @property {string} [apiKey] - The api key sent in the `x-api-key` header for paid tiers.
 * @property {number} [timeout] - The request timeout in milliseconds (default: 10000).
 */

/**
 * The options forwarded to the `/swap` endpoint when a transaction is built.
 *
 * @typedef {Object} SwapBuildOptions
 * @property {boolean} wrapAndUnwrapSol - Whether jupiter should wrap and unwrap native sol automatically.
 * @property {boolean} dynamicComputeUnitLimit - Whether jupiter should simulate to size the compute budget.
 * @property {string} prioritizationFeeLamports - `auto`, or a fixed priority fee in lamports.
 */

/**
 * The response headers that describe the api quota.
 *
 * @typedef {Object} ApiQuota
 * @property {number} remaining - The requests left in the current window.
 * @property {number} limit - The requests allowed per window.
 */

/**
 * The build options sent with every swap transaction request.
 *
 * @type {SwapBuildOptions}
 */
export const SWAP_BUILD_OPTIONS = {
  wrapAndUnwrapSol: true,
  dynamicComputeUnitLimit: true,
  prioritizationFeeLamports: 'auto'
}

export default class JupiterApiClient {
  /**
   * Creates a client for the jupiter swap api.
   *
   * @param {JupiterApiConfig} [config] - The endpoint, api key and timeout.
   */
  constructor (config = {}) {
    /**
     * The endpoint, api key and timeout.
     *
     * @protected
     * @type {JupiterApiConfig}
     */
    this._config = config

    /**
     * The build options for swap transactions.
     *
     * @protected
     * @type {SwapBuildOptions}
     */
    this._buildOptions = SWAP_BUILD_OPTIONS

    /**
     * The quota reported by the last response, when the api returns one.
     *
     * @protected
     * @type {ApiQuota | undefined}
     */
    this._quota = undefined

    /**
     * The time of the last successful response, in milliseconds since the epoch.
     *
     * @protected
     * @type {number | undefined}
     */
    this._lastResponseAt = undefined

    /**
     * The deserializer for versioned transactions, loaded on the first build.
     *
     * @protected
     * @type {typeof VersionedTransaction | undefined}
     */
    this._transactionClass = undefined
  }

  /**
   * Sends a get request to the api.
   *
   * @param {string} path - The endpoint path, starting with a slash.
   * @param {Record<string, string>} query - The query string parameters.
   * @returns {Promise<any>} The decoded json body.
   * @throws {JupiterApiError} If the api answers with an error status.
   */
  async get (path, query) {
    return await this._request(`${path}?${new URLSearchParams(query)}`, { method: 'GET' })
  }

  /**
   * Asks jupiter to build the swap transaction for a quote.
   *
   * @param {JupiterQuote} quote - The quote to execute.
   * @param {string} userPublicKey - The base58 public key that signs and pays.
   * @returns {Promise<VersionedTransaction>} The unsigned versioned transaction.
   * @throws {JupiterApiError} If jupiter cannot build the transaction.
   */
  async buildSwapTransaction (quote, userPublicKey) {
    const body = await this._request('/swap', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quoteResponse: quote.raw, userPublicKey, ...this._buildOptions })
    })

    if (!this._transactionClass) {
      const web3 = await import('@solana/web3.js')

      this._transactionClass = web3.VersionedTransaction
    }

    return this._transactionClass.deserialize(Buffer.from(body.swapTransaction, 'base64'))
  }

  /**
   * Returns the quota reported by the last response.
   *
   * @returns {ApiQuota | undefined} The remaining and total requests, or undefined if the api sent no quota headers.
   */
  getQuota () {
    return this._quota
  }

  /** @private */
  async _request (path, init) {
    const headers = { ...init.headers }

    if (this._config.apiKey) {
      headers['x-api-key'] = this._config.apiKey
    }

    const response = await fetch((this._config.baseUrl ?? 'https://lite-api.jup.ag/swap/v1') + path, {
      ...init,
      headers,
      signal: AbortSignal.timeout(this._config.timeout ?? 10_000)
    })

    const remaining = response.headers.get('x-ratelimit-remaining')

    if (remaining !== null) {
      this._quota = { remaining: Number(remaining), limit: Number(response.headers.get('x-ratelimit-limit')) }
    }

    if (!response.ok) {
      throw new JupiterApiError(path, response.status, await response.text())
    }

    this._lastResponseAt = Date.now()

    return await response.json()
  }
}
