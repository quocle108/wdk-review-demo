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

import NearRpcClient from './rpc-client.js'
import { RpcTimeoutError } from '../errors.js'

/** @typedef {import('./rpc-client.js').NearRpcConfig} NearRpcConfig */

/**
 * The health record of one endpoint in the failover list.
 *
 * @typedef {Object} EndpointHealth
 * @property {string} url - The endpoint the record describes.
 * @property {number} consecutiveFailures - How many requests in a row have failed on it.
 * @property {number} cooldownUntil - The time before which the endpoint is skipped, in milliseconds since the epoch.
 */

/**
 * The rotation rules of the failover client.
 *
 * @typedef {Object} FailoverPolicy
 * @property {number} retries - The number of extra attempts after the first failure.
 * @property {number} cooldown - How long, in milliseconds, a failing endpoint is skipped.
 * @property {number} failureThreshold - How many failures in a row put an endpoint in cooldown.
 */

/**
 * The details of the last switch from one endpoint to another.
 *
 * @typedef {Object} FailoverEvent
 * @property {string} from - The endpoint that failed.
 * @property {string} to - The endpoint the client moved to.
 * @property {string} method - The rpc method that triggered the switch.
 */

/**
 * The rotation rules applied when none are given.
 *
 * @type {FailoverPolicy}
 */
export const DEFAULT_FAILOVER_POLICY = { retries: 3, cooldown: 30_000, failureThreshold: 2 }

export default class FailoverRpcClient {
  /**
   * Creates a client that spreads calls over several near rpc endpoints.
   *
   * @param {(string | NearRpcConfig)[]} endpoints - The endpoints to rotate through, in order of preference.
   * @param {FailoverPolicy} [policy] - The retry and cooldown settings.
   */
  constructor (endpoints, policy = DEFAULT_FAILOVER_POLICY) {
    /**
     * The endpoints in order of preference.
     *
     * @protected
     * @type {(string | NearRpcConfig)[]}
     */
    this._endpoints = endpoints

    /**
     * The retry and cooldown settings.
     *
     * @protected
     * @type {FailoverPolicy}
     */
    this._policy = policy

    /**
     * One client per endpoint, built only when that endpoint is first tried.
     *
     * @protected
     * @type {Map<number, NearRpcClient>}
     */
    this._clients = new Map()

    /**
     * The health records of the endpoints, created after their first failure.
     *
     * @protected
     * @type {Map<number, EndpointHealth>}
     */
    this._health = new Map()

    /**
     * The index of the endpoint used for the next call.
     *
     * @protected
     * @type {number}
     */
    this._active = 0

    /**
     * The last time the client moved away from a failing endpoint.
     *
     * @protected
     * @type {FailoverEvent | undefined}
     */
    this._lastFailover = undefined

    /**
     * The error raised by the most recent failed attempt.
     *
     * @protected
     * @type {Error | undefined}
     */
    this._lastError = undefined
  }

  /**
   * Calls an rpc method, moving to the next endpoint when one fails.
   *
   * @param {string} method - The rpc method to call.
   * @param {unknown} params - The method parameters.
   * @returns {Promise<any>} The result from the first endpoint that answered.
   * @throws {RpcTimeoutError} If every attempt failed.
   */
  async call (method, params) {
    for (let attempt = 0; attempt <= this._policy.retries; attempt++) {
      const index = this._pickEndpoint()

      try {
        return await this._clientAt(index).call(method, params)
      } catch (error) {
        this._lastError = error
        this._markFailure(index, method)
      }
    }

    throw new RpcTimeoutError(method)
  }

  /**
   * Returns the last time the client switched endpoints.
   *
   * @returns {FailoverEvent | undefined} The failing and new endpoint, or undefined when no switch has happened.
   */
  getLastFailover () {
    return this._lastFailover
  }

  /** @private */
  _clientAt (index) {
    if (!this._clients.has(index)) {
      this._clients.set(index, new NearRpcClient(this._endpoints[index]))
    }

    return this._clients.get(index)
  }

  /** @private */
  _pickEndpoint () {
    const now = Date.now()

    for (let offset = 0; offset < this._endpoints.length; offset++) {
      const index = (this._active + offset) % this._endpoints.length
      const health = this._health.get(index)

      if (!health || health.cooldownUntil <= now) {
        return index
      }
    }

    return this._active
  }

  /** @private */
  _markFailure (index, method) {
    const url = String(this._endpoints[index].url ?? this._endpoints[index])
    const health = this._health.get(index) ?? { url, consecutiveFailures: 0, cooldownUntil: 0 }

    health.consecutiveFailures += 1

    if (health.consecutiveFailures >= this._policy.failureThreshold) {
      health.cooldownUntil = Date.now() + this._policy.cooldown
    }

    this._health.set(index, health)

    const next = (index + 1) % this._endpoints.length

    this._lastFailover = { from: url, to: String(this._endpoints[next].url ?? this._endpoints[next]), method }
    this._active = next
  }
}
