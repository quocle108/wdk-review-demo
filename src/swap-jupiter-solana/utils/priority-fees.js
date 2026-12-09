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

/** @typedef {import('@solana/web3.js').Connection} Connection */

/**
 * The priority fee percentiles observed on recent slots.
 *
 * @typedef {Object} PriorityFeeLevels
 * @property {bigint} low - The 25th percentile, in micro-lamports per compute unit.
 * @property {bigint} medium - The median, in micro-lamports per compute unit.
 * @property {bigint} high - The 75th percentile, in micro-lamports per compute unit.
 */

/**
 * The compute budget chosen for a swap transaction.
 *
 * @typedef {Object} ComputeBudget
 * @property {number} unitLimit The compute unit limit requested.
 * @property {bigint} unitPrice - The price per compute unit, in micro-lamports.
 * @property {bigint} priorityFee - The total priority fee in lamports (limit times price, rounded up).
 */

/**
 * The limits that keep priority fees from running away during congestion.
 *
 * @typedef {Object} PriorityFeeCaps
 * @property {bigint} maxUnitPrice - The highest price per compute unit, in micro-lamports.
 * @property {number} maxUnitLimit - The highest compute unit limit a swap may request.
 */

/**
 * The fee caps applied when none are configured.
 *
 * @type {{ maxUnitPrice: bigint, maxUnitLimit: number }}
 */
export const DEFAULT_FEE_CAPS = { maxUnitPrice: 2_000_000n, maxUnitLimit: 1_400_000 }

/**
 * The fee levels assumed when the rpc node does not support `getRecentPrioritizationFees`.
 *
 * @type {PriorityFeeLevels}
 */
const FALLBACK_LEVELS = { low: 1_000n, medium: 10_000n, high: 100_000n }

export default class PriorityFeeEstimator {
  /**
   * Creates a priority fee estimator.
   *
   * @param {Connection} connection - The solana rpc connection used to sample recent fees.
   * @param {PriorityFeeCaps | undefined} caps - The price and limit ceilings.
   */
  constructor (connection, caps = DEFAULT_FEE_CAPS) {
    /**
     * The rpc connection.
     *
     * @protected
     * @type {Connection}
     */
    this._connection = connection

    /**
     * The price and limit ceilings.
     *
     * @protected
     * @type {Object}
     */
    this._caps = caps

    /**
     * The percentiles from the last sample.
     *
     * @protected
     * @type {PriorityFeeLevels | undefined}
     */
    this._levels = undefined

    /**
     * The slot of the newest fee in the last sample.
     *
     * @protected
     * @type {number | null}
     */
    this._sampledSlot = null

    /**
     * The budget returned by the last call to `budgetFor`.
     *
     * @protected
     * @type {ComputeBudget | undefined}
     */
    this._lastBudget = undefined

    /**
     * Whether the node supports the prioritization fee method; unknown until the first call.
     *
     * @protected
     * @type {boolean | null}
     */
    this._supported = null
  }

  /**
   * Samples recent priority fees for the accounts a swap writes to.
   *
   * @param {string[]} writableAccounts - The base58 addresses the swap locks for writing.
   * @returns {Promise<PriorityFeeLevels>} The low, medium and high price levels.
   */
  async sample (writableAccounts) {
    if (this._supported === false) {
      return FALLBACK_LEVELS
    }

    try {
      const fees = await this._connection.getRecentPrioritizationFees({ lockedWritableAccounts: writableAccounts })
      const sorted = fees.map((f) => BigInt(f.prioritizationFee)).sort((a, b) => (a < b ? -1 : 1))
      const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0n

      this._supported = true
      this._sampledSlot = fees.at(-1)?.slot
      this._levels = { low: at(0.25), medium: at(0.5), high: at(0.75) }

      return this._levels
    } catch {
      this._supported = false

      return FALLBACK_LEVELS
    }
  }

  /**
   * Builds a compute budget for a swap.
   *
   * @param {number} unitLimit - The compute units the simulation used.
   * @param {'low' | 'medium' | 'high'} [level] - The fee level to pay (default: 'medium').
   * @returns {{ unitLimit: number, unitPrice: bigint, priorityFee: bigint }} The limit, unit price and total priority fee.
   */
  budgetFor (unitLimit, level = 'medium') {
    const levels = this._levels ?? FALLBACK_LEVELS
    const limit = Math.min(Math.ceil(unitLimit * 1.1), this._caps.maxUnitLimit)
    const price = levels[level] > this._caps.maxUnitPrice ? this._caps.maxUnitPrice : levels[level]

    this._lastBudget = {
      unitLimit: limit,
      unitPrice: price,
      priorityFee: (BigInt(limit) * price + 999_999n) / 1_000_000n
    }

    return this._lastBudget
  }
}
