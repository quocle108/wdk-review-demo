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

import { RestClient } from '../providers/lcd-client.js'
import { GAS_ADJUSTMENT, MIN_GAS_PRICE } from '../constants.js'

/**
 * The fee section a signed transaction carries in its auth info.
 *
 * @typedef {Object} CosmosFee
 * @property {string} denom - The denomination the fee is paid in.
 * @property {bigint} amount - The fee amount, in base units.
 * @property {number} gasLimit - The gas limit the fee buys.
 */

/**
 * The dynamic pricing state of a chain that runs the x/feemarket module.
 *
 * @typedef {Object} FeemarketParams
 * @property {number} baseGasPrice - The current base gas price set by the x/feemarket module.
 * @property {number} maxBlockUtilization - The block gas target the base price adjusts towards.
 */

/**
 * How long a fetched gas price stays fresh before the oracle asks the node again.
 *
 * @type {number}
 */
const GAS_PRICE_TTL_MS = 30_000

/**
 * The route of the x/feemarket module's gas price query, available on chains that run dynamic fees.
 *
 * @type {string}
 */
const FEEMARKET_GAS_PRICE_ROUTE = '/feemarket/v1/gas_price'

/**
 * The upper bound applied to any gas price the node returns, so that a misbehaving endpoint can't make the
 * wallet overpay by orders of magnitude.
 *
 * @internal
 * @type {number}
 */
export const MAX_GAS_PRICE = 1

/**
 * The smallest gas limit the wallet ever writes into a fee, even if simulation reports less.
 *
 * @type {number}
 */
export const MIN_GAS_LIMIT = 50_000

/**
 * Reads gas prices from a node. On chains without a fee market it falls back to the static floor price.
 */
export class GasPriceOracle extends RestClient {
  /**
   * Creates an oracle bound to a node.
   *
   * @param {string} baseUrl - The lcd endpoint to query.
   */
  constructor (baseUrl) {
    super({ baseUrl })

    /** @private */
    this._price = undefined

    /** @private */
    this._fetchedAt = 0
  }

  /**
   * Returns the current minimum gas price.
   *
   * @returns {Promise<number>} The price, in base units per unit of gas, capped at the safety limit.
   */
  async getMinGasPrice () {
    if (this._price === undefined || Date.now() - this._fetchedAt > GAS_PRICE_TTL_MS) {
      this._price = await this._fetchPrice()
      this._fetchedAt = Date.now()
    }

    return Math.min(this._price, MAX_GAS_PRICE)
  }

  /**
   * Fetches the price from the fee market, or returns the static floor if the module isn't present.
   *
   * @protected
   * @returns {Promise<number>} The latest gas price reported by the node.
   */
  async _fetchPrice () {
    try {
      const body = await this._get(FEEMARKET_GAS_PRICE_ROUTE)

      return Number(body.price.amount)
    } catch {
      return MIN_GAS_PRICE
    }
  }
}

/**
 * An oracle that always answers with the same price. Handy for local devnets where the fee market is off.
 */
export class FixedGasPriceOracle extends GasPriceOracle {
  /**
   * Creates an oracle with a constant price.
   *
   * @param {number} price - The gas price to report, in base units per unit of gas.
   */
  constructor (price) {
    super('')

    /** @private */
    this._fixed = price
  }

  /**
   * Returns the configured constant price.
   *
   * @protected
   * @returns {Promise<number>} The price passed to the constructor.
   */
  async _fetchPrice () {
    return this._fixed
  }
}

/**
 * Turns a simulated gas usage into a fee.
 *
 * @param {number} gasUsed - The gas reported by simulation.
 * @param {number} gasPrice - The price per unit of gas.
 * @param {string} denom - The fee denomination.
 * @param {number} [adjustment] - The safety multiplier applied to the gas used (default: 1.4).
 * @returns {CosmosFee} The fee to put into the auth info.
 */
export function computeFee (gasUsed, gasPrice, denom, adjustment = GAS_ADJUSTMENT) {
  const gasLimit = Math.max(MIN_GAS_LIMIT, Math.ceil(gasUsed * adjustment))

  return { denom, amount: BigInt(Math.ceil(gasLimit * gasPrice)), gasLimit }
}
