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

import { InvalidSlippageError } from '../errors.js'

/**
 * The bounds a slippage setting must fall within.
 *
 * @typedef {Object} SlippageBounds
 * @property {number} minBps - The smallest tolerance accepted, in basis points.
 * @property {number} maxBps - The largest tolerance accepted, in basis points.
 */

/**
 * The tolerance picked for a pair, together with the reason it was chosen.
 *
 * @typedef {Object} SlippageDecision
 * @property {number} bps - The tolerance in basis points.
 * @property {'configured' | 'volatile' | 'stable'} reason - Why this tolerance was chosen.
 */

/**
 * The recent volatility of a pair, used to widen the tolerance automatically.
 *
 * @typedef {Object} PairVolatility
 * @property {number} stdDevBps - The standard deviation of recent quotes, in basis points.
 * @property {number} samples - How many quotes the deviation was measured over.
 */

/**
 * The bounds every slippage value is clamped to.
 *
 * @type {SlippageBounds}
 */
export const SLIPPAGE_BOUNDS = { minBps: 1, maxBps: 3_000 }

/**
 * Computes the smallest output a trade may return given a tolerance.
 *
 * @param {bigint} expectedOut - The output promised by the quote.
 * @param {number} slippageBps - The tolerance in basis points.
 * @returns {bigint} The output amount after the tolerance is taken off.
 * @throws {InvalidSlippageError} If the tolerance is below the smallest accepted value.
 * @throws {InvalidSlippageError} If the tolerance is above the largest accepted value.
 */
export function minimumOutput (expectedOut, slippageBps) {
  if (slippageBps < SLIPPAGE_BOUNDS.minBps) {
    throw new InvalidSlippageError(slippageBps)
  }

  if (slippageBps > SLIPPAGE_BOUNDS.maxBps) {
    throw new InvalidSlippageError(slippageBps)
  }

  return expectedOut * BigInt(10_000 - slippageBps) / 10_000n
}

export default class SlippageAdvisor {
  /**
   * Creates an advisor that adapts the slippage tolerance to recent price moves.
   *
   * @param {number} configuredBps - The tolerance chosen by the user, in basis points.
   * @param {string[]} [stableMints] - Mints treated as stablecoins, which get the tightest tolerance.
   */
  constructor (configuredBps, stableMints = []) {
    /**
     * The tolerance chosen by the user.
     *
     * @protected
     * @type {number}
     */
    this._configuredBps = configuredBps

    /**
     * The mints treated as stablecoins.
     *
     * @protected
     * @type {Set<string>}
     */
    this._stableMints = new Set(stableMints)

    /**
     * The clamp applied to every decision.
     *
     * @protected
     * @type {SlippageBounds}
     */
    this._bounds = SLIPPAGE_BOUNDS

    /**
     * The volatility of the last pair measured.
     *
     * @protected
     * @type {PairVolatility | undefined}
     */
    this._volatility = undefined

    /**
     * The decision of the last call to `advise`.
     *
     * @protected
     * @type {SlippageDecision | undefined}
     */
    this._lastDecision = undefined

    /**
     * The output amounts of recent quotes for the current pair, used to measure volatility.
     *
     * @protected
     * @type {bigint[] | undefined}
     */
    this._samples = undefined

    /**
     * The pair the samples belong to, as `inputMint:outputMint`.
     *
     * @protected
     * @type {string | undefined}
     */
    this._samplePair = undefined
  }

  /**
   * Records the output of a quote so later advice can account for price swings.
   *
   * @param {string} pair - The pair key, as `inputMint:outputMint`.
   * @param {bigint} outAmount - The output amount of the quote.
   */
  record (pair, outAmount) {
    if (this._samplePair !== pair) {
      this._samplePair = pair
      this._samples = []
    }

    this._samples.push(outAmount)

    if (this._samples.length > 20) {
      this._samples.shift()
    }

    this._volatility = undefined
  }

  /**
   * Picks a tolerance for a trade.
   *
   * @param {string} inputMint - The mint sold.
   * @param {string} outputMint - The mint bought.
   * @returns {SlippageDecision} The tolerance in basis points and the reason for it.
   */
  advise (inputMint, outputMint) {
    if (this._stableMints.has(inputMint) && this._stableMints.has(outputMint)) {
      this._lastDecision = { bps: this._bounds.minBps * 10, reason: 'stable' }

      return this._lastDecision
    }

    const volatility = this._measure()
    const bps = volatility && volatility.stdDevBps * 2 > this._configuredBps
      ? Math.min(volatility.stdDevBps * 2, this._bounds.maxBps)
      : this._configuredBps

    this._lastDecision = { bps, reason: bps === this._configuredBps ? 'configured' : 'volatile' }

    return this._lastDecision
  }

  /** @private */
  _measure () {
    if (!this._volatility && this._samples?.length >= 3) {
      const values = this._samples.map(Number)
      const mean = values.reduce((a, b) => a + b, 0) / values.length
      const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length

      this._volatility = { stdDevBps: Math.round(Math.sqrt(variance) / mean * 10_000), samples: values.length }
    }

    return this._volatility
  }
}
