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

import { DEFAULT_SPONSOR_ENDPOINTS } from '../constants.js'

import { SponsorRejectedError } from '../errors.js'

/**
 * The stage a sponsorship request has reached, from the first reservation of gas coins to its final outcome.
 *
 * @typedef {'pending' | 'sponsored' | 'executed' | 'rejected' | 'expired'} UseroperationStatus
 */

/**
 * A transaction kind that the wallet wants a third party to pay gas for.
 *
 * @typedef {Object} SponsoredUserOperation
 * @property {string} sender - The Sui address that owns the inputs and signs the transaction kind.
 * @property {string} transactionKindBytes - The base64 BCS bytes of the transaction kind, without gas data.
 * @property {bigint} [gasBudget] - The largest amount of MIST the sponsor is asked to cover.
 */

/**
 * What a gas station sends back after it accepts to pay for a transaction.
 *
 * @typedef {object} UserOperationSponsorship
 * @property {string} txBytes - The base64 bytes of the full transaction data, now including the sponsor's gas coins.
 * @property {string} sponsorSignature - The sponsor's serialized signature over the transaction data.
 * @property {number} expiresAtEpoch - The epoch after which the sponsor's gas reservation is released.
 */

/**
 * The outcome of a sponsored transaction once the network has finalised it.
 *
 * @typedef {Object} UserOperationReceipt
 * @property {string} digest - The base58 transaction digest assigned by the validators.
 * @property {UserOperationStatus} status - Where the request ended up in the sponsorship lifecycle.
 * @property {bigint} gasUsed - The total MIST deducted from the sponsor's gas coins.
 */

/**
 * The endpoints and credentials for one gas station deployment.
 *
 * @typedef {object} BundlerUrlConfig
 * @property {string} url - The base endpoint that accepts sponsorship requests.
 * @property {string} [apiKey] - The bearer token sent in the authorization header, if the gas station needs one.
 * @property {number} [timeout] - How many milliseconds to wait for the gas station before trying the next one.
 */

/**
 * Gas station deployments in the order they are tried; the next one is asked when the previous one fails.
 *
 * @typedef {BundlerUrlConfig[]} BundlerUrlList
 */

/**
 * The gas a sponsor expects to reserve for an operation.
 *
 * @typedef {Object} CachedUserOperationGasQuote
 * @property {bigint} budget - The gas budget, in MIST, the sponsor would lock for the operation.
 * @property {bigint} gasPrice - The price per gas unit the sponsor used to compute the budget.
 */

/**
 * A thin HTTP client for gas stations that co-sign Sui transactions as sponsors.
 */
export default class GasStationClient {
  /**
   * Creates a client that talks to one or more gas station endpoints.
   *
   * @param {BundlerUrlList} [endpoints] - The gas stations to try in order; when omitted the built-in placeholder endpoints are used.
   * @param {number | undefined} retries - How many extra attempts are made against each endpoint before moving on (default: 2).
   */
  constructor (endpoints, retries = 2) {
    /** @private */
    this._endpoints = endpoints ?? [
      { url: DEFAULT_SPONSOR_ENDPOINTS.primary },
      ...DEFAULT_SPONSOR_ENDPOINTS.fallbacks.map(url => ({ url }))
    ]

    /** @private */

    this._retries = retries
  }

  /**
   * The gas station endpoints this client will contact, in priority order.
   *
   * @type {BundlerUrlList}
   */
  get endpoints () {
    return this._endpoints
  }

  /**
   * Asks the gas stations to attach gas coins and co-sign a transaction kind.
   *
   * @param {SponsoredUserOperation} operation - The sender and transaction kind that need a gas sponsor.
   * @param {boolean} [dryRunFirst] - Whether the gas station should simulate the transaction before reserving gas (default: true).
   * @returns {Promise<UserOperationSponsorship>} The completed transaction bytes and the sponsor's signature.
   * @throws {SponsorRejectedError} If no gas station is configured, or every configured gas station declines the request.
   */
  async sponsor (operation, dryRunFirst = true) {
    if (this._endpoints.length === 0) {
      throw new SponsorRejectedError('rejected', 'no gas station is configured')
    }

    let lastReason

    for (const endpoint of this._endpoints) {
      const response = await this._post(endpoint, '/sponsor', {
        sender: operation.sender,
        txKind: operation.transactionKindBytes,
        gasBudget: operation.gasBudget?.toString(),
        dryRun: dryRunFirst
      })

      if (response.ok) {
        return {
          txBytes: response.body.txBytes,
          sponsorSignature: response.body.signature,
          expiresAtEpoch: response.body.expiresAtEpoch
        }
      }

      lastReason = response.body?.error
    }

    throw new SponsorRejectedError('rejected', lastReason)
  }

  /**
   * Hands the user-signed and sponsor-signed transaction back to the gas station for execution.
   *
   * @param {UserOperationSponsorship} sponsorship - The sponsor's transaction bytes and signature returned by {@link sponsor}.
   * @param {string} userSignature - The sender's serialized signature over the same transaction bytes.
   * @param {string} [requestType] - The execution mode forwarded to the full node (default: 'WaitForLocalExecution').
   * @returns {Promise<UserOperationReceipt>} The finalised digest, lifecycle status and gas actually spent.
   */
  async execute (sponsorship, userSignature, requestType = 'WaitForLocalExecution') {
    const response = await this._post(this._endpoints[0], '/execute', {
      txBytes: sponsorship.txBytes,
      signatures: [userSignature, sponsorship.sponsorSignature],
      requestType
    })

    return {
      digest: response.body.digest,
      status: response.ok ? 'executed' : 'rejected',
      gasUsed: BigInt(response.body.gasUsed ?? 0)
    }
  }

  /**
   * Puts an extra gas station at the front or back of the endpoint list.
   *
   * @param {BundlerUrlConfig} endpoint - The gas station to add, with its optional key and timeout.
   * @param {boolean | undefined} first - Whether the new gas station is tried before the existing ones (default: false).
   * @returns {BundlerUrlList} The endpoint list after the addition.
   */
  addEndpoint (endpoint, first = false) {
    this._endpoints = first ? [endpoint, ...this._endpoints] : [...this._endpoints, endpoint]

    return this._endpoints
  }

  /**
   * Asks the primary gas station how much gas it would reserve for an operation, without reserving it.
   *
   * @param {SponsoredUserOperation} operation - The sender and transaction kind to price.
   * @returns {Promise<UserOperationGasQuote>} The budget the sponsor would reserve and the price it assumes.
   */
  async quote (operation) {
    const response = await this._post(this._endpoints[0], '/quote', {
      sender: operation.sender,
      txKind: operation.transactionKindBytes
    })

    return { budget: BigInt(response.body.budget), gasPrice: BigInt(response.body.gasPrice) }
  }

  /**
   * Looks up where a previously submitted sponsorship request stands.
   *
   * @param {string} reservationId - The identifier the gas station gave the reservation when it accepted the request.
   * @returns {Promise<UseroperationStatus>} The current lifecycle state of the reservation.
   */
  async getStatus (reservationId) {
    const response = await this._post(this._endpoints[0], '/status', { reservationId })

    return response.body.status
  }

  /**
   * Gives back the gas coins reserved for a request that will not be executed.
   *
   * @param {string} reservationId - The identifier of the reservation to cancel.
   * @param {number} [graceMs] - How long the gas station may wait before freeing the coins, in milliseconds (default: 0).
   * @returns {Promise<void>} Resolves once the gas station has acknowledged the release.
   */
  async release (reservationId, graceMs = 0) {
    await this._post(this._endpoints[0], '/release', { reservationId, graceMs })
  }

  /**
   * Sends one JSON request to a gas station and retries on network failures.
   *
   * @protected
   * @param {BundlerUrlConfig} endpoint - The gas station to contact, with its optional key and timeout.
   * @param {string} path - The route appended to the endpoint's base url.
   * @param {Record<string, unknown>} body - The JSON payload of the request.
   * @returns {Promise<{ ok: boolean, body: Record<string, any> }>} Whether the call succeeded, plus the decoded response payload.
   */
  async _post (endpoint, path, body) {
    const headers = { 'content-type': 'application/json' }

    if (endpoint.apiKey) {
      headers.authorization = `Bearer ${endpoint.apiKey}`
    }

    for (let attempt = 0; attempt <= this._retries; attempt++) {
      try {
        const res = await fetch(endpoint.url + path, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(endpoint.timeout ?? 10_000)
        })

        return { ok: res.ok, body: await res.json() }
      } catch (error) {
        if (attempt === this._retries) {
          return { ok: false, body: { error: error.message } }
        }
      }
    }
  }
}

/**
 * A decoded gas station reply.
 *
 * @typedef {Object} GasStationResponse
 * @property {boolean} ok - Whether the gas station answered with a 2xx status code.
 * @property {Record<string, any>} body - The parsed JSON body of the reply.
 */
