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

import { UnsupportedRouteError } from '../errors.js'

/** @typedef {import('./gasless-redeemer.js').BundlerUrl} BundlerUrl */
/** @typedef {import('../types.js').WormholeChainId} WormholeChainId */
/** @typedef {import('../types.js').MultiChainTransferRoute} MultiChainTransferRoute */

/**
 * The bundlers registered for one destination chain.
 *
 * @typedef {Object} BundlerUrlEntry
 * @property {WormholeChainId} chain - The chain the bundlers serve.
 * @property {BundlerUrl[]} urls - The bundler endpoints, preferred first.
 * @property {string} entryPoint - The entry point they all accept.
 */

/**
 * A directory of bundlers that can sponsor redeems on the destination side of a transfer.
 */
export class BundlerDirectory {
  /**
   * Creates a directory from a list of entries.
   *
   * @param {BundlerUrlEntry[]} [entries] - The initial bundler entries, one per chain.
   */
  constructor (entries = []) {
    /**
     * The registered bundlers, keyed by wormhole chain id.
     *
     * @protected
     * @type {Map<WormholeChainId, BundlerUrlEntry>}
     */
    this._entries = new Map(entries.map(e => [e.chain, e]))
  }

  /**
   * Registers or replaces the bundlers for a chain.
   *
   * @param {BundlerUrlEntry} entry - The chain, endpoints and entry point.
   * @param {boolean} [append] - Add the endpoints to an existing entry instead of replacing it (default: false).
   */
  register (entry, append = false) {
    const existing = this._entries.get(entry.chain)

    if (append && existing) {
      this._entries.set(entry.chain, { ...existing, urls: [...existing.urls, ...entry.urls] })
      return
    }

    this._entries.set(entry.chain, entry)
  }

  /**
   * Returns the preferred bundler for a chain.
   *
   * @param {WormholeChainId} chain - The destination chain.
   * @param {number} [rank] - Which endpoint to return, 0 being the most preferred (default: 0).
   * @returns {BundlerUrl} The bundler endpoint at that rank.
   * @throws {UnsupportedRouteError} If no bundler is registered for the chain.
   */
  bundlerFor (chain, rank = 0) {
    const entry = this._entries.get(chain)

    if (!entry || !entry.urls[rank]) {
      throw new UnsupportedRouteError(0, chain)
    }

    return entry.urls[rank]
  }

  /**
   * Tells whether gasless redeem is possible for a route.
   *
   * @param {MultiChainTransferRoute} route - The transfer route whose destination chain must have a bundler.
   * @param {boolean} [requireAutomatic] - Only accept routes that are already relayed automatically (default: false).
   * @returns {boolean} True if a bundler serves the destination chain.
   */
  supportsRoute (route, requireAutomatic = false) {
    if (requireAutomatic && route.redeem !== 'automatic') {
      return false
    }

    return this._entries.has(route.toChain)
  }

  /**
   * Lists every endpoint in the directory.
   *
   * @param {string | null} [entryPoint] - Only return endpoints bound to this entry point, or all when null (default: null).
   * @returns {BundlerUrl[]} The bundler endpoints across every chain.
   */
  allUrls (entryPoint = null) {
    return [...this._entries.values()]
      .filter(e => entryPoint === null || e.entryPoint === entryPoint)
      .flatMap(e => e.urls)
  }
}
