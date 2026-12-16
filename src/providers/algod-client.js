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

import algosdk from 'algosdk'

import { DEFAULT_RETRY_POLICY } from '../constants.js'
import { NodeRequestError } from '../errors.js'

/** @typedef {import('algosdk').Algodv2} Algodv2 */
/** @typedef {import('algosdk').modelsv2.NodeStatusResponse} NodeStatusResponse */
/** @typedef {import('../constants.js').RetryPolicy} RetryPolicy */

/**
 * Connection settings for an algod REST endpoint, whether self-hosted or offered by a node provider.
 *
 * @typedef {Object} AlgodClientConfig
 * @property {string} url - The base url of the algod REST endpoint.
 * @property {string} [token=''] - The API token sent in the X-Algo-API-Token header.
 * @property {number} [port] - The port of the endpoint, when it is not part of the url (default: 443).
 * @property {RetryPolicy} [retry] - Overrides how failed requests are retried.
 */

/**
 * A point-in-time reading of how far the node has synced with the network.
 *
 * @typedef {Object} NodeHealthSnapshot
 * @property {bigint} lastRound - The latest round the node reported as committed.
 * @property {number} catchupTime - Milliseconds the node has spent catching up; zero when fully synced.
 * @property {number} checkedAt - The unix timestamp, in milliseconds, at which the status was read.
 */

/**
 * What the node knows about a submitted transaction while it waits in, or has just left, the pool.
 *
 * @typedef {Object} PendingPoolTransactionInfo
 * @property {bigint} [confirmedRound] - The round in which the transaction was committed, if any.
 * @property {string} poolError - The reason the node dropped the transaction, or an empty string.
 * @property {bigint} [assetIndex] - The id of the asset created by the transaction, if it was an asset creation.
 * @property {bigint} [applicationIndex] - The id of the application created by the transaction, if any.
 */

/**
 * A thin wrapper around the algosdk node client that adds retries and remembers the node's health.
 */
export default class AlgodClient {
  /**
   * Creates a client for a single algod node.
   *
   * @param {{ url: string, token?: string, port?: number, retry?: RetryPolicy }} config - Where the node lives and how to authenticate with it.
   */
  constructor (config) {
    /**
     * The settings this client was created with.
     *
     * @protected
     * @type {AlgodClientConfig}
     */
    this._config = config

    /**
     * The retry behaviour applied to every request this client sends.
     *
     * @protected
     * @type {import("../constants.js").RetryPolicy}
     */
    this._retry = config.retry ?? DEFAULT_RETRY_POLICY

    /**
     * The underlying sdk client, built on first use so that constructing the wallet stays offline.
     *
     * @protected
     * @type {Algodv2 | undefined}
     */
    this._sdkClient = undefined

    /**
     * The node status read most recently by {@link getHealth}; empty until the first call.
     *
     * @protected
     */
    this._lastHealth = undefined

    /**
     * The genesis id reported by the node, compared against the configured network on first use.
     *
     * @protected
     * @type {string | undefined}
     */
    this._genesisId = undefined
  }

  /**
   * The algosdk client, created lazily from the stored configuration.
   *
   * @protected
   * @type {import("algosdk").Algodv2}
   */
  get _client () {
    if (!this._sdkClient) {
      const { url, token = '', port = 443 } = this._config
      this._sdkClient = new algosdk.Algodv2(token, url, port)
    }

    return this._sdkClient
  }

  /**
   * Reads the node's sync status and keeps a copy for later inspection.
   *
   * @returns {Promise<NodeHealthSnapshot>} The node's latest round and catch-up state at the time of the call.
   * @throws {NodeRequestError} If the node can't be reached after all retries.
   */
  async getHealth () {
    /** @type {NodeStatusResponse} */
    const status = await this._withRetry(() => this._client.status().do())

    this._lastHealth = {
      lastRound: BigInt(status.lastRound),
      catchupTime: Number(status.catchupTime),
      checkedAt: Date.now()
    }

    return this._lastHealth
  }

  /**
   * Returns the genesis identifier the node is running on.
   *
   * @returns {Promise<string>}
   * @throws {NodeRequestError} If the node can't be reached after all retries.
   */
  async getGenesisId () {
    if (this._genesisId === undefined) {
      const params = await this._withRetry(() => this._client.getTransactionParams().do())
      this._genesisId = params.genesisID
    }

    return this._genesisId
  }

  /**
   * Submits signed transaction bytes to the node's transaction pool.
   *
   * @param {Uint8Array | Uint8Array[]} signed - One signed transaction, or every member of a signed atomic group.
   * @returns {Promise<string>} The id of the first transaction, which is also how the group is tracked.
   * @throws {NodeRequestError} If the node rejects the submission.
   */
  async sendRaw (signed) {
    const { txid } = await this._withRetry(() => this._client.sendRawTransaction(signed).do())

    return txid
  }

  /**
   * Looks up a transaction that is still in, or has just left, the node's pool.
   *
   * @param {string} txId - The transaction identifier returned at submission time.
   * @returns {Promise<{ confirmedRound?: bigint, poolError: string, assetIndex?: bigint, applicationIndex?: bigint }>} The pool status, including the confirmed round once committed.
   * @throws {NodeRequestError} If the node can't be reached after all retries.
   */
  async getPending (txId) {
    const info = await this._withRetry(() => this._client.pendingTransactionInformation(txId).do())

    return {
      confirmedRound: info.confirmedRound,
      poolError: info.poolError,
      assetIndex: info.assetIndex,
      applicationIndex: info.applicationIndex
    }
  }

  /**
   * Runs a request, repeating it with exponential backoff when it fails.
   *
   * @protected
   * @template T
   * @param {() => Promise<T>} request - The node call to perform.
   * @returns {Promise<T>} Whatever the request resolved with on its first successful attempt.
   * @throws {NodeRequestError} If every attempt failed.
   */
  async _withRetry (request) {
    let delay = this._retry.backoffMs
    let lastError

    for (let attempt = 0; attempt < this._retry.attempts; attempt++) {
      try {
        return await request()
      } catch (error) {
        lastError = error
        await new Promise(resolve => setTimeout(resolve, delay))
        delay *= 2
      }
    }

    throw new NodeRequestError(`The algod node did not answer after ${this._retry.attempts} attempts.`, { cause: lastError })
  }
}
