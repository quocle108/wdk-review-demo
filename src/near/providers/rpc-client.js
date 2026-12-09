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

import { RpcRequestError, RpcTimeoutError } from '../errors.js'

/**
 * The endpoint and request settings of a near json-rpc connection.
 *
 * @typedef {Object} NearRpcConfig
 * @property {string} url - The http endpoint of the near json-rpc node.
 * @property {number} [timeout] - The number of milliseconds to wait for a response (default: 15000).
 * @property {Record<string, string>} [headers] - Extra http headers sent with every request, such as an api key.
 */

/**
 * The status payload a node reports about itself.
 *
 * @typedef {Object} TmpNearNodeStatus
 * @property {string} chainId - The chain the node follows, e.g. `mainnet` or `testnet`.
 * @property {number} latestBlockHeight - The height of the newest block known to the node.
 * @property {boolean} syncing - Whether the node is still catching up with the network.
 */

/**
 * The genesis values that never change for the lifetime of a network.
 *
 * @typedef {Object} NearGenesisInfo
 * @property {string} chainId - The network name declared in the genesis config, such as 'mainnet' or 'testnet'.
 * @property {number} genesisHeight - The height of the first block.
 * @property {bigint} minGasPrice - The floor price of one gas unit, in yoctonear.
 */

/**
 * The counters this client collects about its own traffic.
 *
 * @typedef {object} NearRpcStats
 * @property {number} requests - How many requests were sent since the client was created.
 * @property {number} failures - How many of those requests ended with an rpc or transport error.
 */

/**
 * A single json-rpc request body.
 *
 * @typedef {Object} JsonRpcEnvelope
 * @property {'2.0'} jsonrpc - The protocol version marker.
 * @property {number} id - The request identifier echoed by the node.
 * @property {string} method - The rpc method to call.
 * @property {unknown} params - The parameters of the method.
 */

/**
 * The template every request body is copied from.
 *
 * @type {{ jsonrpc: '2.0', id: number, method: string, params: unknown }}
 */
const ENVELOPE_TEMPLATE = Object.freeze({ jsonrpc: '2.0', id: 0, method: '', params: null })

export default class NearRpcClient {
  /**
   * Creates a json-rpc client for a near node.
   *
   * @param {string | NearRpcConfig} config - The node url, or the full client configuration.
   */
  constructor (config) {
    /**
     * The normalized client configuration.
     *
     * @protected
     * @type {Object}
     */
    this._config = typeof config === 'string' ? { url: config } : config

    /**
     * The id given to the next request; increased after each call.
     *
     * @protected
     * @type {number}
     */
    this._nextId = 1

    /**
     * The genesis information, which is loaded once and then served from memory.
     *
     * @protected
     * @type {NearGenesisInfo | null}
     */
    this._genesis = null

    /**
     * The status of the node at the time of the last health check.
     *
     * @protected
     * @type {NearNodeStatus | undefined}
     */
    this._lastStatus = undefined

    /**
     * The wall-clock time of the last health check, in milliseconds since the epoch.
     *
     * @protected
     * @type {number | null}
     */
    this._lastStatusAt = null

    /**
     * The request and failure counters.
     *
     * @protected
     * @type {NearRpcStats}
     */
    this._stats = { requests: 0, failures: 0 }

    /**
     * The abort controller of the request in flight, kept so that `close` can cancel it.
     *
     * @protected
     * @type {AbortController | null}
     */
    this._inflight = null
  }

  /**
   * Calls a json-rpc method on the node.
   *
   * @param {string} method - The name of the rpc method.
   * @param {unknown} params - The method parameters, sent as-is.
   * @returns {Promise<any>} The `result` field of the node response.
   * @throws {RpcRequestError} If the node answers with an error object.
   * @throws {RpcTimeoutError} If the node does not answer before the configured timeout.
   */
  async call (method, params) {
    const body = { ...ENVELOPE_TEMPLATE, id: this._nextId++, method, params }

    this._inflight = new AbortController()
    this._stats.requests += 1

    const timer = setTimeout(() => this._inflight.abort(), this._config.timeout ?? 15_000)

    try {
      const response = await fetch(this._config.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...this._config.headers },
        body: JSON.stringify(body),
        signal: this._inflight.signal
      })
      const json = await response.json()

      if (json.error) {
        this._stats.failures += 1
        throw new RpcRequestError(method, json.error)
      }

      return json.result
    } catch (error) {
      if (error.name === 'AbortError') {
        this._stats.failures += 1
        throw new RpcTimeoutError(method)
      }

      throw error
    } finally {
      clearTimeout(timer)
      this._inflight = undefined
    }
  }

  /**
   * Runs a `query` request, the rpc entry point for account, key and contract views.
   *
   * @param {Record<string, unknown>} request The query parameters, including `request_type`.
   * @returns {Promise<any>} The query result returned by the node.
   */
  async query (request) {
    return await this.call('query', request)
  }

  /**
   * Returns the genesis information of the network the node belongs to.
   *
   * @returns {Promise<NearGenesisInfo>} The chain id, first block height and minimum gas price.
   */
  async getGenesis () {
    if (!this._genesis) {
      const raw = await this.call('EXPERIMENTAL_genesis_config', {})

      this._genesis = { chainId: raw.chain_id, genesisHeight: raw.genesis_height, minGasPrice: BigInt(raw.min_gas_price) }
    }

    return this._genesis
  }

  /**
   * Returns the node status, reusing the last answer for a few seconds.
   *
   * @param {number} [maxAge=5000] - How old, in milliseconds, a stored status may be before it is fetched again.
   * @returns {Promise<NearNodeStatus>} The chain id, head height and sync flag of the node.
   */
  async getStatus (maxAge = 5000) {
    if (!this._lastStatus || Date.now() - this._lastStatusAt > maxAge) {
      const raw = await this.call('status', [])

      this._lastStatus = {
        chainId: raw.chain_id,
        latestBlockHeight: raw.sync_info.latest_block_height,
        syncing: raw.sync_info.syncing
      }
      this._lastStatusAt = Date.now()
    }

    return this._lastStatus
  }

  /**
   * Returns a copy of the traffic counters.
   *
   * @returns {NearRpcStats} The request and failure totals.
   */
  getStats () {
    return { ...this._stats }
  }

  /**
   * Cancels the request in flight, if any. See [WDK docs](https://docs.wallet.tether.io/sdk/get-started).
   */
  close () {
    this._inflight?.abort()
  }
}
