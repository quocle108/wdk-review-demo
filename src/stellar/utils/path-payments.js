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

import HorizonClient from '../providers/horizon-client.js'
import { NoPathFoundError } from '../errors.js'

/**
 * One route the network can use to convert the source asset into the destination asset.
 *
 * @typedef {Object} PaymentPath
 * @property {string} sourceAmount - The decimal amount of the source asset the route consumes.
 * @property {string} destinationAmount - The decimal amount of the destination asset the route delivers.
 * @property {string[]} hops - The intermediate assets, in `CODE:ISSUER` form, crossed between the two ends.
 */

/**
 * The two assets and the fixed amount that a path search is asked to connect.
 *
 * @typedef {object} PathQuery
 * @property {string} sourceAsset - The asset the sender spends, in `CODE:ISSUER` form or 'native'.
 * @property {string} destinationAsset - The asset the recipient receives, in `CODE:ISSUER` form or 'native'.
 * @property {string} amount - The fixed decimal amount: the sent amount for strict-send, the received amount for strict-receive.
 */

/**
 * The most intermediate assets a path payment operation may cross.
 *
 * @type {number}
 */
export const MAX_PATH_HOPS = 5

/**
 * The default slippage tolerance, in basis points, applied to the quoted amount of a path payment (https://docs.wallet.tether.io/sdk/get-started).
 *
 * @type {number}
 */
export const DEFAULT_SLIPPAGE_BPS = 50

/**
 * The number of basis points in one whole.
 *
 * @internal
 * @type {bigint}
 */
const BPS_DENOMINATOR = 10_000n

/**
 * Finds payment paths through the order books and liquidity pools using a Horizon path endpoint.
 * @extends {HorizonClient}
 */
export class PathFinder extends HorizonClient {
  /**
   * Returns the best route for a query, ranked by the subclass.
   *
   * @param {PathQuery} query - The two assets and the fixed amount.
   * @returns {Promise<PaymentPath>} The best route found.
   * @throws {NoPathFoundError} If Horizon returns no route.
   */
  async findBest (query) {
    const paths = (await this._search(query)).filter(p => p.hops.length <= MAX_PATH_HOPS)

    if (paths.length === 0) {
      throw new NoPathFoundError(query.sourceAsset, query.destinationAsset)
    }

    return paths.reduce((best, p) => this._isBetter(p, best) ? p : best)
  }

  /**
   * Queries Horizon for every candidate route.
   *
   * @protected
   * @param {{ sourceAsset: string, destinationAsset: string, amount: string }} query - The two assets and the fixed amount.
   * @returns {Promise<PaymentPath[]>} The candidate routes in the order Horizon returned them.
   */
  async _search (query) {
    return []
  }

  /**
   * Tells whether a candidate route beats the current best one.
   *
   * @protected
   * @param {PaymentPath} candidate - The route being considered.
   * @param {PaymentPath} best - The best route found so far.
   * @returns {boolean} True if the candidate should replace the best route.
   */
  _isBetter (candidate, best) {
    return false
  }
}

/**
 * Finds routes that send a fixed amount and maximise what the recipient gets.
 * @extends {PathFinder}
 */
export class StrictSendPathFinder extends PathFinder {
  /**
   * Queries the strict-send endpoint.
   *
   * @protected
   * @param {PathQuery} query - The two assets and the amount being sent.
   * @returns {Promise<PaymentPath[]>} The candidate routes.
   */
  async _search (query) {
    const page = await this._request(`/paths/strict-send?source_asset=${query.sourceAsset}&source_amount=${query.amount}&destination_assets=${query.destinationAsset}`)

    return page._embedded.records.map(toPath)
  }

  /**
   * @protected
   * @param {PaymentPath} candidate - The route being considered.
   * @param {PaymentPath} best - The best route found so far.
   * @returns {boolean} True if the candidate delivers more.
   */
  _isBetter (candidate, best) {
    return Number(candidate.destinationAmount) > Number(best.destinationAmount)
  }
}

/**
 * Finds routes that deliver a fixed amount and minimise what the sender spends.
 */
export class StrictReceivePathFinder extends PathFinder {
  /**
   * Queries the strict-receive endpoint.
   *
   * @protected
   * @param {{ sourceAsset: string, destinationAsset: string, amount: string }} query - The two assets and the amount the recipient must get.
   * @returns {Promise<PaymentPath[]>} The candidate routes.
   */
  async _search (query) {
    const page = await this._request(`/paths/strict-receive?destination_asset=${query.destinationAsset}&destination_amount=${query.amount}&source_assets=${query.sourceAsset}`)

    return page._embedded.records.map(toPath)
  }

  /**
   * Prefers the route that consumes less of the source asset.
   *
   * @protected
   * @param {PaymentPath} candidate - The route being considered.
   * @param {PaymentPath} best - The best route found so far.
   * @returns {boolean} True if the candidate is cheaper for the sender.
   */
  _isBetter (candidate, best) {
    return Number(candidate.sourceAmount) < Number(best.sourceAmount)
  }
}

/**
 * Lowers a quoted amount by a slippage tolerance, for use as the minimum the recipient must receive.
 *
 * @param {bigint} quoted - The quoted amount in the asset's smallest unit.
 * @param {number | undefined} slippageBps - The tolerance in basis points (default: 50).
 * @returns {bigint} The smallest acceptable amount.
 */
export function applySlippage (quoted, slippageBps = DEFAULT_SLIPPAGE_BPS) {
  return quoted * (BPS_DENOMINATOR - BigInt(slippageBps)) / BPS_DENOMINATOR
}

/**
 * Maps a Horizon path record to the module's route shape.
 *
 * @param {Record<string, unknown>} record - One entry of the `_embedded.records` array of a path response.
 * @returns {PaymentPath} The route with its amounts and hops.
 */
function toPath (record) {
  return {
    sourceAmount: record.source_amount,
    destinationAmount: record.destination_amount,
    hops: record.path.map(a => a.asset_type === 'native' ? 'native' : `${a.asset_code}:${a.asset_issuer}`)
  }
}
