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

import { BundlerClient } from './bundler-client.js'

import { BundlerError } from '../errors.js'

/** @typedef {import('../types.js').BundlerUrl} BundlerUrl */
/** @typedef {import('../types.js').UserOperation} UserOperation */

/**
 * The health record kept for one bundler of the pool.
 *
 * @typedef {Object} BundlerUrlHealth
 * @property {BundlerUrl} url - The bundler endpoint.
 * @property {number} failures - The consecutive failures since the last success.
 * @property {number} lastLatencyMs - How long the last successful request took.
 */

/**
 * The bundlers a pool fails over between and when it gives up on one of them.
 *
 * @typedef {Object} BundlerPoolOptions
 * @property {BundlerUrl[]} bundlerUrls - The bundlers to rotate between, in order of preference.
 * @property {string} entryPoint - The entry point shared by every bundler.
 * @property {number} [maxFailures] - The consecutive failures after which a bundler is skipped.
 */

/**
 * Spreads user operations over several bundlers and skips the ones that keep failing.
 */
export class BundlerPool {
  /**
   * Creates a pool over a list of bundler endpoints.
   *
   * @param {BundlerPoolOptions} options - The endpoints, entry point and failure threshold.
   */
  constructor (options) {
    /**
     * The health of every bundler, in preference order.
     *
     * @protected
     * @type {BundlerUrlHealth[]}
     */
    this._health = options.bundlerUrls.map(url => ({ url, failures: 0, lastLatencyMs: 0 }))

    /** @private */
    this._clients = new Map(options.bundlerUrls.map(url => [url, new BundlerClient({ bundlerUrl: url, entryPoint: options.entryPoint })]))

    /** @private */
    this._maxFailures = options.maxFailures ?? 3
  }

  /**
   * Lists the endpoints that are currently considered healthy.
   *
   * @param {boolean} [byLatency] - Order the endpoints by their last measured latency instead of preference (default: false).
   * @returns {BundlerUrl[]} The usable endpoints.
   */
  healthyUrls (byLatency = false) {
    const healthy = this._health.filter(h => h.failures < this._maxFailures)
    const ordered = byLatency ? [...healthy].sort((a, b) => a.lastLatencyMs - b.lastLatencyMs) : healthy

    return ordered.map(h => h.url)
  }

  /**
   * Sends a user operation to the first healthy bundler that accepts it.
   *
   * @param {UserOperation} userOp - The signed operation.
   * @returns {Promise<string>} The user operation hash returned by the accepting bundler.
   * @throws {BundlerError} If no healthy bundler accepted the operation.
   */
  async sendUserOperation (userOp) {
    for (const url of this.healthyUrls()) {
      const started = Date.now()
      try {
        const hash = await this._clients.get(url).sendUserOperation(userOp)
        this._record(url, true, Date.now() - started)
        return hash
      } catch (_) {
        this._record(url, false, 0)
      }
    }

    throw new BundlerError('No bundler accepted the user operation.')
  }

  /**
   * Clears the failure count of a bundler so it is tried again.
   *
   * @param {BundlerUrl} url - The endpoint to reset.
   * @param {number} [failures] - The failure count to set it back to (default: 0).
   */
  reset (url, failures = 0) {
    const entry = this._health.find(h => h.url === url)

    if (entry) {
      entry.failures = failures
    }
  }

  /**
   * Updates the health record of a bundler after a request.
   *
   * @protected
   * @param {BundlerUrl} url - The endpoint that served the request.
   * @param {boolean} ok - Whether the request succeeded.
   * @param {number} latencyMs - The request duration, used only on success.
   * @returns {void} Nothing; the health table is updated in place.
   */
  _record (url, ok, latencyMs) {
    const entry = this._health.find(h => h.url === url)
    entry.failures = ok ? 0 : entry.failures + 1

    if (ok) {
      entry.lastLatencyMs = latencyMs
    }
  }
}
