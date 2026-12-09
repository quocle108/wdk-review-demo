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

import { EventEmitter } from 'events'

import { HorizonRequestError } from '../errors.js'
import { HORIZON_MAX_PAGE_SIZE } from '../constants.js'

/**
 * A balance line as Horizon reports it on an account record.
 *
 * @typedef {Object} HorizonBalanceLine
 * @property {string} asset_type - One of 'native', 'credit_alphanum4', 'credit_alphanum12' or 'liquidity_pool_shares'.
 * @property {string} balance - The decimal balance with seven fractional digits.
 * @property {string} [asset_code] - The asset code, absent for lumens.
 * @property {string} [asset_issuer] - The issuer's G-address, absent for lumens.
 * @property {string} selling_liabilities - The amount reserved by open sell offers.
 */

/**
 * The part of a Horizon account resource that the wallet reads for sequence numbers, reserves and balances.
 *
 * @typedef {Object} HorizonAccountRecord
 * @property {string} id - The account's G-address.
 * @property {string} sequence - The current sequence number, as a decimal string.
 * @property {number} subentry_count - How many trustlines, offers, data entries and extra signers the account owns.
 * @property {HorizonBalanceLine[]} balances - One line per asset the account holds.
 */

/**
 * Recent inclusion fees as published by the Horizon fee statistics endpoint.
 *
 * @typedef {Object} HorizonFeeStats
 * @property {string} last_ledger_base_fee - The base fee of the most recently closed ledger, in stroops.
 * @property {Record<string, string>} fee_charged - The distribution of fees actually charged, keyed by percentile.
 */

/**
 * The HTTP status codes after which a request is worth repeating.
 *
 * @internal
 * @type {number[]}
 */
const RETRYABLE_STATUSES = [429, 503, 504]

/**
 * How long to wait, in milliseconds, before the first retry; each later retry doubles it.
 *
 * @type {number}
 */
const INITIAL_BACKOFF_MS = 250

/**
 * The media type Horizon uses for problem documents describing a failed request.
 *
 * @type {string}
 */
export const PROBLEM_CONTENT_TYPE = 'application/problem+json'

/**
 * The header Horizon sends with the ledger sequence that served a response.
 *
 * @internal
 * @type {string}
 */
export const LATEST_LEDGER_HEADER = 'latest-ledger'

/**
 * A minimal JSON-over-HTTP transport with retries. Subclasses add the endpoints of a specific service.
 *
 * @interface
 */
export class JsonHttpClient extends EventEmitter {
  /**
   * Creates a client bound to one base url.
   *
   * @param {string} baseUrl - The scheme and host every request path is resolved against.
   */
  constructor (baseUrl) {
    super()

    /**
     * The scheme and host every request path is resolved against.
     *
     * @protected
     * @type {string}
     */
    this._baseUrl = baseUrl.replace(/\/$/, '')
  }

  /**
   * Performs a request and decodes the JSON body, retrying on throttling and gateway errors.
   *
   * @protected
   * @param {string} path - The request path, including any query string.
   * @param {RequestInit} [init] - Extra fetch options such as the method and body.
   * @param {number} [retries] - How many times a retryable status may be repeated (default: 2).
   * @returns {Promise<unknown>} The decoded JSON body.
   * @throws {HorizonRequestError} If the server answers with a status that is not worth retrying.
   * @throws {HorizonRequestError} If a retryable status persists after the last retry.
   */
  async _request (path, init = {}, retries = 2) {
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(this._baseUrl + path, init)

      if (response.ok) {
        this.emit('ledger', Number(response.headers.get(LATEST_LEDGER_HEADER)))

        return await response.json()
      }

      if (attempt >= retries || !RETRYABLE_STATUSES.includes(response.status)) {
        const problem = response.headers.get('content-type') === PROBLEM_CONTENT_TYPE ? await response.json() : {}

        throw new HorizonRequestError(response.status, problem.title ?? response.statusText, problem.extras?.result_codes?.operations)
      }

      await new Promise(resolve => setTimeout(resolve, INITIAL_BACKOFF_MS * 2 ** attempt))
    }
  }
}

/**
 * The Horizon REST client used by the wallet accounts to read ledger state and submit envelopes.
 *
 * @see https://developers.stellar.org/docs/data/apis/horizon
 */
export default class HorizonClient extends JsonHttpClient {
  /**
   * Fetches an account record.
   *
   * @param {string} accountId - The G-address to look up.
   * @returns {Promise<HorizonAccountRecord | undefined>} The record, or undefined when the account is not funded.
   */
  async getAccount (accountId) {
    try {
      return await this._request(`/accounts/${accountId}`)
    } catch (error) {
      if (error.status === 404) return undefined
      throw error
    }
  }

  /**
   * Fetches the fee statistics of the last few ledgers.
   *
   * @returns {Promise<HorizonFeeStats>} The base fee and the percentile distribution of charged fees.
   */
  async getFeeStats () {
    return await this._request('/fee_stats')
  }

  /**
   * Returns the most common fee charged recently.
   *
   * @returns {Promise<string>} The mode of the charged-fee distribution, in stroops.
   */
  async getFeeStatsMode () {
    const stats = await this.getFeeStats()

    return stats.fee_charged.mode
  }

  /**
   * Lists the payments involving an account, newest first.
   *
   * @param {string} accountId - The G-address whose payments are listed.
   * @param {number} [limit] - How many records to return (default: 50).
   * @returns {Promise<unknown[]>} The raw payment operation records.
   */
  async getPayments (accountId, limit = 50) {
    const size = Math.min(limit, HORIZON_MAX_PAGE_SIZE)
    const page = await this._request(`/accounts/${accountId}/payments?order=desc&limit=${size}`)

    return page._embedded.records
  }

  /**
   * Submits a signed transaction envelope.
   *
   * @param {string} envelope - The base64 XDR of the signed envelope.
   * @param {number} retries - How many times a gateway timeout may be retried.
   * @returns {Promise<unknown>} The transaction record Horizon returns once the ledger closes.
   */
  async submit (envelope, retries) {
    const body = new URLSearchParams({ tx: envelope })

    return await this._request('/transactions', { method: 'POST', body }, retries)
  }

  /**
   * Fetches a transaction by hash.
   *
   * @param {string} hash - The hex hash of the transaction.
   * @returns {Promise<unknown>} The transaction record.
   */
  async getTransaction (hash) {
    return await this._request(`/transactions/${hash}`)
  }
}

/**
 * A Horizon client that follows a collection with server-sent events and re-emits each new record.
 */
export class HorizonStreamClient extends HorizonClient {
  /**
   * Starts streaming the payments of an account.
   *
   * @param {string} accountId - The G-address to watch.
   * @param {string} [cursor] - The paging token to resume from (default: 'now').
   */
  watchPayments (accountId, cursor = 'now') {
    /** @private */
    this._source = new EventSource(`${this._baseUrl}/accounts/${accountId}/payments?cursor=${cursor}`)
    this._source.onmessage = event => this.emit('payment', JSON.parse(event.data))
  }

  /**
   * Closes the event stream, if one is open.
   */
  close () {
    this._source?.close()
  }
}
