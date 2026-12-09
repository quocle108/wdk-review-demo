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

import { PaymasterRejectedError, PaymasterTimeoutError, UnsignedUserOperationError } from '../errors.js'

/** @typedef {import('starknet').Call} StarknetCall */
/** @typedef {import('../types.js').BundlerUrl} BundlerUrl */
/** @typedef {import('../types.js').SponsoredUserOperation} SponsoredUserOperation */
/** @typedef {import('../types.js').UserOperationReceipt} UserOperationReceipt */
/** @typedef {import('../types.js').UserOperationStatus} UserOperationStatus */
/** @typedef {import('../types.js').UserOperationBatch} UserOperationBatch */

/**
 * An exchange rate the paymaster offers for refunding gas in an alternative token.
 *
 * @typedef {Object} PaymasterTokenQuote
 * @property {string} token - The gas token being quoted.
 * @property {bigint} priceInStrk - The amount of STRK one whole token is worth.
 * @property {number} decimals - The decimals of the gas token.
 */

/**
 * Connection settings for a SNIP-29 paymaster endpoint.
 *
 * @typedef {Object} PaymasterClientOptions
 * @property {BundlerUrl} url - The base endpoint of the paymaster service.
 * @property {string} [apiKey] - The key sent in the x-paymaster-api-key header.
 * @property {number} [timeout] - The request timeout, in milliseconds.
 */

/**
 * A minimal json-rpc client for SNIP-29 starknet paymasters.
 *
 * @see https://github.com/starknet-io/SNIPs
 */
export class PaymasterClient {
  /**
   * Creates a paymaster client bound to one service endpoint.
   *
   * @param {PaymasterClientOptions} options - The endpoint, credentials and timeout of the service.
   */
  constructor (options) {
    /**
     * The endpoint every json-rpc request is posted to.
     *
     * @protected
     * @type {BundlerUrl}
     */
    this._url = options.url

    /** @private */
    this._apiKey = options.apiKey

    /** @private */
    this._timeout = options.timeout ?? 15_000

    /** @private */
    this._requestId = 0
  }

  /**
   * The endpoint of the paymaster this client talks to.
   *
   * @type {BundlerUrl}
   */
  get url () {
    return this._url
  }

  /**
   * Checks whether the paymaster service is reachable and accepting requests.
   *
   * @param {number} [retries] - How many failed pings are tolerated before giving up (default: 2).
   * @returns {Promise<boolean>} True when the service answered the availability probe.
   */
  async isAvailable (retries = 2) {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await this._call('paymaster_isAvailable', [])
      } catch (_) {}
    }

    return false
  }

  /**
   * Lists the tokens the paymaster accepts as gas payment, with their current prices.
   *
   * @param {boolean} [includeInactive] - Also return tokens that are temporarily disabled (default: false).
   * @returns {Promise<PaymasterTokenQuote[]>} The supported gas tokens and their STRK exchange rates.
   */
  async getSupportedTokens (includeInactive = false) {
    const tokens = await this._call('paymaster_getSupportedTokens', [])
    return tokens
      .filter(t => includeInactive || t.active)
      .map(t => ({ token: t.token_address, priceInStrk: BigInt(t.price_in_strk), decimals: t.decimals }))
  }

  /**
   * Asks the paymaster to wrap a list of calls into an outside-execution request.
   *
   * @param {string} account - The address of the account that will sign the request.
   * @param {StarknetCall[]} calls - The calls to run.
   * @param {string | null} [gasToken] - The token used for reimbursement; null asks for sponsorship (default: null).
   * @returns {Promise<SponsoredUserOperation>} The unsigned user operation with its typed data to sign.
   */
  async buildUserOperation (account, calls, gasToken = null) {
    const result = await this._call('paymaster_buildTransaction', [{ user_address: account, calls, gas_token: gasToken }])

    return {
      id: result.tracking_id,
      calls,
      typedData: result.typed_data,
      gasToken: gasToken ?? undefined
    }
  }

  /**
   * Submits a signed user operation for execution.
   *
   * @param {SponsoredUserOperation} operation - The operation, signed by the account owner.
   * @returns {Promise<UserOperationReceipt>} The relayed transaction hash and the gas token amount charged.
   * @throws {UnsignedUserOperationError} If the operation has not been signed yet.
   * @throws {PaymasterRejectedError} If the paymaster refuses the operation.
   */
  async executeUserOperation (operation) {
    if (!operation.signature) {
      throw new UnsignedUserOperationError(operation.id)
    }

    const result = await this._call('paymaster_executeTransaction', [{
      tracking_id: operation.id,
      typed_data: operation.typedData,
      signature: operation.signature
    }])

    if (result.error) {
      throw new PaymasterRejectedError(result.error.message)
    }

    return {
      trackingId: operation.id,
      transactionHash: result.transaction_hash,
      gasTokenCharged: BigInt(result.gas_token_charged ?? 0)
    }
  }

  /**
   * Submits several signed operations as one batch.
   *
   * @param {UserOperationBatch} batch - The operations and the atomicity flag.
   * @param {number} [maxBatchSize] - The largest number of operations sent in a single request (default: 16).
   * @returns {Promise<UserOperationReceipt[]>} One receipt per operation, in the same order as the batch.
   */
  async executeUserOperationBatch (batch, maxBatchSize = 16) {
    const receipts = []

    for (let i = 0; i < batch.operations.length; i += maxBatchSize) {
      const chunk = batch.operations.slice(i, i + maxBatchSize)
      receipts.push(...await Promise.all(chunk.map(op => this.executeUserOperation(op))))
    }

    return receipts
  }

  /**
   * Polls the paymaster until an operation leaves the pending state.
   *
   * @param {string} trackingId - The id returned when the operation was built.
   * @param {number} [timeoutMs] - The total time allowed before the wait is abandoned (default: 60000).
   * @param {number} [intervalMs] - The pause between two polls, in milliseconds (default: 1500).
   * @returns {Promise<UserOperationStatus>} The first non-pending status reported for the operation.
   * @throws {PaymasterTimeoutError} If the operation is still pending when the timeout elapses.
   */
  async waitForUserOperation (trackingId, timeoutMs = 60000, intervalMs = 1500) {
    const deadline = Date.now() + timeoutMs

    while (Date.now() < deadline) {
      const { status } = await this._call('paymaster_trackingIdToLatestHash', [trackingId])
      if (status !== 'pending') {
        return status
      }
      await new Promise(resolve => setTimeout(resolve, intervalMs))
    }

    throw new PaymasterTimeoutError(trackingId)
  }

  /** @private */
  async _call (method, params) {
    const response = await fetch(this._url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(this._apiKey && { 'x-paymaster-api-key': this._apiKey }) },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++this._requestId, method, params }),
      signal: AbortSignal.timeout(this._timeout)
    })

    const { result, error } = await response.json()

    if (error) {
      throw new PaymasterRejectedError(error.message)
    }

    return result
  }
}
