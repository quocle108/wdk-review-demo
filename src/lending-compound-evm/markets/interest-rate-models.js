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

import { BLOCKS_PER_YEAR, EXP_SCALE } from '../constants.js'

/** @typedef {import('./market-registry.js').MarketSnapshot} MarketSnapshot */

/**
 * The per-block coefficients of a jump-rate interest model as stored by the model contract.
 *
 * @typedef {Object} JumpRateParams
 * @property {bigint} baseRatePerBlock - The borrow rate at zero utilization, scaled by 1e18.
 * @property {bigint} multiplierPerBlock - The slope of the rate below the kink, scaled by 1e18.
 * @property {bigint} jumpMultiplierPerBlock - The slope of the rate above the kink, scaled by 1e18.
 * @property {bigint} kink - The utilization at which the jump slope starts, scaled by 1e18.
 */

/**
 * Annualised rates of a market derived from its per-block rates and current utilization.
 *
 * @typedef {object} MarketRates
 * @property {number} borrowApy - The yearly borrow rate, compounded per block, as a fraction (0.05 is 5%).
 * @property {number} supplyApy - The yearly supply rate, compounded per block, as a fraction.
 * @property {number} utilization - The share of the market's assets currently lent out, between 0 and 1.
 */

/**
 * The parameters of the stablecoin jump-rate model governance deployed for the usdt market.
 *
 * @type {JumpRateParams}
 */
export const USDT_RATE_PARAMS = Object.freeze({
  baseRatePerBlock: 0n,
  multiplierPerBlock: 15_220_700_152n,
  jumpMultiplierPerBlock: 41_856_925_418_569n,
  kink: 800_000_000_000_000_000n
})

/**
 * The parameters of the volatile-asset model used by the eth and wbtc markets.
 *
 * @type {{ baseRatePerBlock: bigint, multiplierPerBlock: bigint, jumpMultiplierPerBlock: bigint, kink: bigint }}
 */
export const VOLATILE_RATE_PARAMS = Object.freeze({
  baseRatePerBlock: 9_512_937_595n,
  multiplierPerBlock: 85_616_438_356n,
  jumpMultiplierPerBlock: 1_902_587_519_025n,
  kink: 600_000_000_000_000_000n
})

/**
 * The share of interest that goes to reserves when a market doesn't report one, scaled by 1e18 (10%).
 *
 * @internal
 * @type {bigint}
 */
const DEFAULT_RESERVE_FACTOR = 100_000_000_000_000_000n

/**
 * A model that maps a market's utilization to per-block borrow and supply rates. Subclasses implement the
 * borrow curve; the supply rate is derived from it the same way for every model.
 */

export class InterestRateModel {
  /**
   * Computes how much of the market is lent out.
   *
   * @param {MarketSnapshot} snapshot - The market's cash, borrows and reserves.
   * @returns {bigint} The utilization, scaled by 1e18.
   */
  utilization ({ cash, totalBorrows, totalReserves }) {
    if (totalBorrows === 0n) return 0n

    return (totalBorrows * EXP_SCALE) / (cash + totalBorrows - totalReserves)
  }

  /**
   * Returns the borrow rate per block for a utilization.
   *
   * @param {bigint} utilization The utilization, scaled by 1e18.
   * @returns {bigint} The borrow rate per block, scaled by 1e18.
   */
  borrowRatePerBlock (utilization) {
    throw new TypeError('Interest rate models must implement borrowRatePerBlock.')
  }

  /**
   * Returns the supply rate per block, which is the borrow rate scaled by utilization minus the reserve cut.
   *
   * @param {bigint} utilization - The utilization, scaled by 1e18.
   * @param {bigint} [reserveFactor] - The share of interest kept as reserves, scaled by 1e18 (default: 100000000000000000n).
   * @returns {bigint} The supply rate per block, scaled by 1e18.
   */
  supplyRatePerBlock (utilization, reserveFactor = DEFAULT_RESERVE_FACTOR) {
    const borrow = this.borrowRatePerBlock(utilization)

    return (utilization * ((borrow * (EXP_SCALE - reserveFactor)) / EXP_SCALE)) / EXP_SCALE
  }

  /**
   * Computes yearly rates for a market snapshot.
   *
   * @param {import('./market-registry.js').MarketSnapshot} snapshot - The market's cash, borrows and reserves.
   * @returns {MarketRates} The compounded borrow and supply rates and the utilization.
   */
  rates (snapshot) {
    const u = this.utilization(snapshot)
    const toApy = (perBlock) => (1 + Number(perBlock) / Number(EXP_SCALE)) ** BLOCKS_PER_YEAR - 1

    return {
      borrowApy: toApy(this.borrowRatePerBlock(u)),
      supplyApy: toApy(this.supplyRatePerBlock(u)),
      utilization: Number(u) / Number(EXP_SCALE)
    }
  }
}

/**
 * The original "white paper" model: the borrow rate grows linearly with utilization, with no kink.
 */
export class WhitePaperInterestRateModel extends InterestRateModel {
  /**
   * Creates a linear model.
   *
   * @param {bigint} baseRatePerBlock The rate at zero utilization, scaled by 1e18.
   * @param {bigint} multiplierPerBlock - The slope of the line, scaled by 1e18.
   */
  constructor (baseRatePerBlock, multiplierPerBlock) {
    super()

    /** @private */
    this._base = baseRatePerBlock

    /** @private */

    this._multiplier = multiplierPerBlock
  }

  /**
   * Returns the linear borrow rate.
   *
   * @param {bigint} utilization - The utilization, scaled by 1e18.
   * @returns {bigint} The borrow rate per block, scaled by 1e18.
   */
  borrowRatePerBlock (utilization) {
    return (utilization * this._multiplier) / EXP_SCALE + this._base
  }
}

/**
 * The jump-rate model: linear up to the kink, then a much steeper slope that pushes borrowers to repay before
 * the market runs out of cash.
 * @extends {InterestRateModel}
 */
export class JumpRateModel extends InterestRateModel {
  /**
   * Creates a jump-rate model.
   *
   * @param {JumpRateParams} params - The base rate, both slopes and the kink.
   */
  constructor (params) {
    super()

    /**
     * The curve parameters this model evaluates.
     *
     * @protected
     * @type {{ baseRatePerBlock: bigint, multiplierPerBlock: bigint, jumpMultiplierPerBlock: bigint, kink: bigint }}
     */
    this._params = params
  }

  /**
   * Returns the borrow rate on the two-slope curve.
   *
   * @param {bigint} utilization - The utilization, scaled by 1e18.
   * @returns {bigint} The borrow rate per block, scaled by 1e18.
   */
  borrowRatePerBlock (utilization) {
    const { baseRatePerBlock, multiplierPerBlock, jumpMultiplierPerBlock, kink } = this._params
    const normal = (Math.min(Number(utilization), Number(kink)) * Number(multiplierPerBlock)) / Number(EXP_SCALE)

    if (utilization <= kink) {
      return BigInt(Math.floor(normal)) + baseRatePerBlock
    }

    return BigInt(Math.floor(normal)) + baseRatePerBlock + ((utilization - kink) * jumpMultiplierPerBlock) / EXP_SCALE
  }
}

/**
 * The second version of the jump-rate model, which governance can update in place. It behaves like the first
 * version, but the module re-reads its parameters every time because they may change between blocks. See https://eips.ethereum.org/EIPS/eip-1559 for details.
 */
export default class JumpRateModelV2 extends JumpRateModel {
  /**
   * Replaces the curve parameters after a governance update.
   *
   * @param {JumpRateParams} params - The new curve parameters.
   */
  update (params) {
    this._params = params
  }
}

/**
 * A model that returns the same rate at every utilization. Used for tests and for markets that governance
 * froze at a fixed rate.
 * @extends {InterestRateModel}
 */
export class FixedRateModel extends InterestRateModel {
  /**
   * Creates a fixed-rate model.
   *
   * @param {bigint} ratePerBlock - The borrow rate per block, scaled by 1e18.
   */
  constructor (ratePerBlock) {
    super()

    /** @private */

    this._rate = ratePerBlock
  }

  /**
   * Returns the fixed rate, whatever the utilization.
   *
   * @param {bigint} utilization - Ignored; present for interface compatibility.
   * @returns {bigint} The configured borrow rate per block.
   */
  borrowRatePerBlock (utilization) {
    return this._rate
  }
}
