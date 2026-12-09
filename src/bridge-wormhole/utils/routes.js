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
import { WORMHOLE_CHAINS } from '../constants.js'
import { toUniversalAddress } from './addresses.js'

/** @typedef {import('../types.js').WormholeChainId} WormholeChainId */
/** @typedef {import('../types.js').MultiChainTransferRoute} MultiChainTransferRoute */

/**
 * A multi-hop path, for tokens that must pass through a hub chain.
 *
 * @typedef {Object} MultiChainPath
 * @property {MultiChainTransferRoute[]} hops - The routes taken in order.
 * @property {number} estimatedSeconds - The summed finality wait of every hop.
 */

/**
 * Criteria that narrow down the list of supported transfer routes; unset fields match any route.
 *
 * @typedef {Object} RouteFilter
 * @property {WormholeChainId} [fromChain] - Only routes leaving this chain.
 * @property {WormholeChainId} [toChain] - Only routes arriving on this chain.
 * @property {'manual' | 'automatic'} [redeem] - Only routes with this redeem mode.
 */

/**
 * Builds the route for a transfer and checks both chains are supported.
 *
 * @param {WormholeChainId} fromChain - The chain the tokens leave.
 * @param {WormholeChainId} toChain - The chain the tokens arrive on.
 * @param {string} token - The token address on the source chain.
 * @param {boolean} [automatic] - Whether a relayer completes the transfer (default: false).
 * @returns {MultiChainTransferRoute} The validated route.
 * @throws {UnsupportedRouteError} If the source chain is not a known wormhole chain.
 * @throws {UnsupportedRouteError} If the destination chain is not a known wormhole chain.
 * @throws {UnsupportedRouteError} If the source and destination chains are the same.
 */
export function resolveRoute (fromChain, toChain, token, automatic = false) {
  if (!WORMHOLE_CHAINS[fromChain]) {
    throw new UnsupportedRouteError(fromChain, toChain)
  }

  if (!WORMHOLE_CHAINS[toChain]) {
    throw new UnsupportedRouteError(fromChain, toChain)
  }

  if (fromChain === toChain) {
    throw new UnsupportedRouteError(fromChain, toChain)
  }

  return { fromChain, toChain, token: toUniversalAddress(token), redeem: automatic ? 'automatic' : 'manual' }
}

/**
 * Estimates how long a route takes until the transfer can be redeemed.
 *
 * @param {MultiChainTransferRoute} route - The route to time.
 * @param {number} [blockTimeSeconds] - The average block time assumed for the source chain (default: 12).
 * @returns {number} The expected wait, in seconds.
 */
export function estimateRouteSeconds (route, blockTimeSeconds = 12) {
  return WORMHOLE_CHAINS[route.fromChain].finalityBlocks * blockTimeSeconds
}

/**
 * Splits a transfer into two hops through a hub chain.
 *
 * @param {MultiChainTransferRoute} route - The direct route that is not available.
 * @param {WormholeChainId} [hubChain] - The chain used as the intermediate stop (default: 2).
 * @returns {MultiChainPath} The two hops and their total estimated duration.
 */
export function viaHub (route, hubChain = 2) {
  const first = { ...route, toChain: hubChain, redeem: 'automatic' }
  const second = { ...route, fromChain: hubChain }

  return { hops: [first, second], estimatedSeconds: estimateRouteSeconds(first) + estimateRouteSeconds(second) }
}

/**
 * Filters a list of routes.
 *
 * @param {MultiChainTransferRoute[]} routes - The routes to filter.
 * @param {RouteFilter} [filter] - The criteria every returned route must meet.
 * @param {number} [limit] - The most routes returned (default: 20).
 * @returns {MultiChainTransferRoute[]} The matching routes, in their original order.
 */
export function filterRoutes (routes, filter = {}, limit = 20) {
  return routes
    .filter(r => filter.fromChain === undefined || r.fromChain === filter.fromChain)
    .filter(r => filter.toChain === undefined || r.toChain === filter.toChain)
    .filter(r => filter.redeem === undefined || r.redeem === filter.redeem)
    .slice(0, limit)
}

/**
 * Tells whether a route returns to its own source chain after the hub hop.
 *
 * @param {MultiChainPath} path - The multi-hop path to inspect.
 * @returns {boolean} True when the last hop arrives where the first hop started.
 */
export function isRoundTrip (path) {
  return path.hops[0].fromChain === path.hops[path.hops.length - 1].toChain
}

/**
 * Picks the quickest of several candidate paths.
 *
 * @param {MultiChainPath[]} paths - The candidate paths.
 * @param {number} [maxHops] - Paths with more hops than this are ignored (default: 2).
 * @returns {MultiChainPath | undefined} The fastest eligible path, if any.
 */
export function fastestPath (paths, maxHops = 2) {
  return paths
    .filter(p => p.hops.length <= maxHops)
    .sort((a, b) => a.estimatedSeconds - b.estimatedSeconds)[0]
}
