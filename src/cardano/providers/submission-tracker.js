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

import { TransactionExpiredError } from '../errors.js'

/** @typedef {import('./blockfrost-client.js').default} BlockfrostClient */

/**
 * The on-chain inclusion of a submitted transaction.
 *
 * @typedef {Object} InclusionInfo
 * @property {string} blockHash - The hash of the block that includes the transaction.
 * @property {number} blockHeight - The height of that block.
 * @property {number} slot - The slot of that block.
 */

/**
 * The confirmation progress of a submitted transaction.
 *
 * @typedef {Object} ConfirmationProgress
 * @property {string} txHash - The transaction being tracked.
 * @property {number} confirmations - How many blocks have been added on top of the including block.
 * @property {boolean} settled - Whether the confirmations reached the configured depth.
 */

/**
 * The thresholds that decide when a transaction is settled or given up on.
 *
 * @typedef {Object} SettlementPolicy
 * @property {number} depth - The confirmations needed before a transaction counts as settled.
 * @property {number} pollMs - The time between two inclusion checks.
 */

/**
 * The settlement policy used when none is given; 15 blocks is about five minutes on mainnet.
 *
 * @type {SettlementPolicy}
 */
export const DEFAULT_SETTLEMENT = { depth: 15, pollMs: 20_000 }

export default class SubmissionTracker {
  /**
   * Creates a tracker that follows one submitted transaction until it settles.
   *
   * @param {BlockfrostClient} provider - The client used for transaction and block lookups.
   * @param {string} txHash - The hash of the submitted transaction.
   * @param {number} ttl - The slot after which the transaction can no longer be included.
   * @param {SettlementPolicy} [policy] - The depth and polling interval.
   */
  constructor (provider, txHash, ttl, policy = DEFAULT_SETTLEMENT) {
    /**
     * The provider used for lookups.
     *
     * @protected
     * @type {BlockfrostClient}
     */
    this._provider = provider

    /**
     * The hash of the tracked transaction.
     *
     * @protected
     * @type {string}
     */
    this._txHash = txHash

    /**
     * The last slot at which the transaction may still be included.
     *
     * @protected
     * @type {number}
     */
    this._ttl = ttl

    /**
     * The settlement depth and polling interval.
     *
     * @protected
     * @type {SettlementPolicy}
     */
    this._policy = policy

    /**
     * Where the transaction was included; unknown until the provider indexes it.
     *
     * @protected
     * @type {InclusionInfo | undefined}
     */
    this._inclusion = undefined

    /**
     * The progress reported by the last poll.
     *
     * @protected
     * @type {ConfirmationProgress | undefined}
     */
    this._progress = undefined

    /**
     * The height of the chain tip at the last poll.
     *
     * @protected
     * @type {number | undefined}
     */
    this._tipHeight = undefined

    /**
     * The fee the transaction paid, in lovelace, read once it is included.
     *
     * @protected
     * @type {bigint | undefined}
     */
    this._fee = undefined

    /**
     * The polling loop that is running, shared by every caller of `waitUntilSettled`.
     *
     * @protected
     * @type {Promise<ConfirmationProgress> | undefined}
     */
    this._waiting = undefined
  }

  /**
   * Checks the inclusion and depth of the transaction once.
   *
   * @returns {Promise<ConfirmationProgress>} The current number of confirmations and the settled flag.
   * @throws {TransactionExpiredError} If the chain passed the ttl slot without including the transaction.
   */
  async poll () {
    const tip = await this._provider.get('/blocks/latest')

    this._tipHeight = tip.height

    if (!this._inclusion) {
      const tx = await this._provider.get(`/txs/${this._txHash}`)

      if (!tx) {
        if (tip.slot > this._ttl) {
          throw new TransactionExpiredError(this._txHash, this._ttl)
        }

        this._progress = { txHash: this._txHash, confirmations: 0, settled: false }

        return this._progress
      }

      this._inclusion = { blockHash: tx.block, blockHeight: tx.block_height, slot: tx.slot }
      this._fee = BigInt(tx.fees)
    }

    const confirmations = this._tipHeight - this._inclusion.blockHeight

    this._progress = { txHash: this._txHash, confirmations, settled: confirmations >= this._policy.depth }

    return this._progress
  }

  /**
   * Polls until the transaction reaches the settlement depth.
   *
   * @returns {Promise<ConfirmationProgress>} The final progress, with `settled` set to true.
   * @throws {TransactionExpiredError} If the transaction expires before being included.
   */
  async waitUntilSettled () {
    this._waiting ??= (async () => {
      let progress = await this.poll()

      while (!progress.settled) {
        await new Promise((resolve) => setTimeout(resolve, this._policy.pollMs))
        progress = await this.poll()
      }

      return progress
    })()

    return await this._waiting
  }

  /**
   * Returns the fee the transaction paid.
   *
   * @returns {bigint | undefined} The fee in lovelace, or undefined until the transaction is included.
   */
  getFee () {
    return this._fee
  }
}
