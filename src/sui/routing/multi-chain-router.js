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

import { SuiClient } from '@mysten/sui/client'

import { KNOWN_NETWORKS } from '../constants.js'

import { UnknownNetworkError } from '../errors.js'

/** @typedef {import('../constants.js').MultiChainNetworkEntry} MultiChainNetworkEntry */

/**
 * One network route: the client that serves it and how much it is trusted.
 *
 * @typedef {Object} MultichainRoute
 * @property {string} network - The short name of the network, such as 'testnet'.
 * @property {SuiClient} client - The JSON-RPC client bound to the network's full node.
 * @property {number} priority - Lower values are preferred when several routes serve the same network.
 */

/**
 * The settings that decide how requests are spread over networks.
 *
 * @typedef {Object} MultiChainConfig
 * @property {Record<string, string>} [overrides] - Custom full node urls keyed by network name, replacing the built-in ones.
 * @property {string} [defaultNetwork] - The network used when a request does not name one.
 * @property {boolean} [allowUnknown] - Whether a name absent from the known list may be treated as a raw full node url.
 */

/**
 * Balances of one coin type gathered from several networks.
 *
 * @typedef {Object} MultiChainBalance
 * @property {string} coinType - The Move type of the coin that was summed.
 * @property {{ [key: string]: bigint }} perNetwork - The balance on each queried network, in base units.
 * @property {bigint} total - The sum of every per-network balance.
 */

/**
 * Routes Sui requests to the right full node when one wallet works across mainnet, testnet and devnet.
 */
export default class MultiChainRouter {
  /**
   * Creates a router with routes for the known networks and any overrides.
   *
   * @param {{ overrides?: Record<string, string>, defaultNetwork?: string, allowUnknown?: boolean }} [config] - The overrides and default network; every field is optional.
   */
  constructor (config = {}) {
    /** @private */
    this._config = config

    /**
     * @protected
     * @type {Map<string, MultiChainRoute>}
     */
    this._routes = new Map()

    for (const [name, entry] of Object.entries(KNOWN_NETWORKS)) {
      const url = config.overrides?.[name] ?? entry.fullnodeUrl
      this._routes.set(name, { network: name, client: new SuiClient({ url }), priority: 0 })
    }
  }

  /**
   * Every network this router can currently reach, ordered by priority.
   *
   * @type {MultiChainRoute[]}
   */
  get routes () {
    return [...this._routes.values()].sort((a, b) => a.priority - b.priority)
  }

  /**
   * Finds the route for a network name.
   *
   * @param {string} [network] - The network to route to when the caller has a preference (default: 'mainnet').
   * @returns {{ network: string, client: SuiClient, priority: number }} The route whose client should handle the request.
   * @throws {UnknownNetworkError} If the network is not known and unknown networks are not allowed.
   */
  resolve (network = 'mainnet') {
    const route = this._routes.get(network)

    if (route) {
      return route
    }

    if (!this._config.allowUnknown) {
      throw new UnknownNetworkError(network)
    }

    return this.register(network, network)
  }

  /**
   * Adds or replaces a route at runtime.
   *
   * @param {string} network - The name callers will use to select the route.
   * @param {string} url - The JSON-RPC endpoint of the full node to use.
   * @param {number} [priority] - The route's rank among routes for the same name, lowest first (default: 10).
   * @returns {MultiChainRoute} The route that was stored.
   */
  register (network, url, priority = 10) {
    const route = { network, client: new SuiClient({ url }), priority }
    this._routes.set(network, route)

    return route
  }

  /**
   * Reads the balance of a coin type for one owner on several networks and adds it up.
   *
   * @param {string} owner - The Sui address whose coins are counted.
   * @param {string[]} networks - The names of the networks to query.
   * @param {string} [coinType] - The Move type of the coin to sum (default: '0x2::sui::SUI').
   * @returns {Promise<{ coinType: string, perNetwork: Record<string, bigint>, total: bigint }>} The per-network balances and their sum.
   */
  async getBalanceAcross (owner, networks, coinType = '0x2::sui::SUI') {
    const perNetwork = {}
    let total = 0n

    for (const network of networks) {
      const { totalBalance } = await this.resolve(network).client.getBalance({ owner, coinType })
      perNetwork[network] = BigInt(totalBalance)
      total += perNetwork[network]
    }

    return { coinType, perNetwork, total }
  }

  /**
   * Asks every route for its chain identifier and drops routes that answer with the wrong one.
   *
   * @param {boolean} [removeMismatched] - Whether routes whose identifier differs from the known one are deleted (default: false).
   * @returns {Promise<string[]>} The names of the networks whose identifier did not match.
   */
  async verifyRoutes (removeMismatched = false) {
    const mismatched = []

    for (const [name, route] of this._routes) {
      const expected = KNOWN_NETWORKS[name]?.chainIdentifier

      if (expected && (await route.client.getChainIdentifier()) !== expected) {
        mismatched.push(name)

        if (removeMismatched) {
          this._routes.delete(name)
        }
      }
    }

    return mismatched
  }
}
