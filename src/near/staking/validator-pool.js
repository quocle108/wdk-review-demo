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

import { ValidatorNotActiveError } from '../errors.js'

/** @typedef {import('../providers/rpc-client.js').default} NearRpcClient */

/**
 * The fee a staking pool takes from rewards, as a fraction.
 *
 * @typedef {Object} PoolRewardFee
 * @property {number} numerator - The numerator of the fee fraction.
 * @property {number} denominator - The denominator of the fee fraction.
 */

/**
 * The delegation state of one account inside a staking pool.
 *
 * @typedef {Object} PoolDelegation
 * @property {bigint} staked - The yoctonear currently earning rewards.
 * @property {bigint} unstaked - The yoctonear waiting to be withdrawn.
 * @property {boolean} canWithdraw - Whether the unstaking period of the waiting amount has ended.
 */

/**
 * The validator set entry of a pool for the current epoch.
 *
 * @typedef {Object} ValidatorSeat
 * @property {string} accountId - The account of the validator.
 * @property {bigint} stake - The total stake backing the validator.
 * @property {number} expectedBlocks - The number of blocks the validator should produce in the epoch.
 * @property {number} producedBlocks - The number of blocks it has actually produced.
 */

/**
 * The epoch boundaries the pool reports rewards against.
 *
 * @typedef {Object} EpochWindow
 * @property {string} epochId - The hash that identifies the epoch.
 * @property {number} startHeight - The first block of the epoch.
 * @property {number} length - The number of blocks in an epoch.
 */

/**
 * The fee assumed for a pool when the contract does not answer `get_reward_fee_fraction`.
 *
 * @type {PoolRewardFee}
 */
const FALLBACK_REWARD_FEE = { numerator: 10, denominator: 100 }

export default class ValidatorPool {
  /**
   * Creates a handle on a staking pool contract.
   *
   * @param {NearRpcClient} client - The rpc client used to view the pool and the validator set.
   * @param {string} poolId - The account id of the staking pool contract, e.g. `astro-stakers.poolv1.near`.
   */
  constructor (client, poolId) {
    /**
     * The rpc client of the pool.
     *
     * @protected
     * @type {NearRpcClient}
     */
    this._client = client

    /**
     * The staking pool account id.
     *
     * @protected
     * @type {string}
     */
    this._poolId = poolId

    /**
     * The reward fee of the pool; it changes rarely, so it is read once per instance.
     *
     * @protected
     * @type {PoolRewardFee | undefined}
     */
    this._rewardFee = undefined

    /**
     * The seat of the pool in the current validator set.
     *
     * @protected
     * @type {ValidatorSeat | undefined}
     */
    this._seat = undefined

    /**
     * The epoch the seat was read for; when the chain moves to a new epoch the seat is read again.
     *
     * @protected
     * @type {EpochWindow | undefined}
     */
    this._epoch = undefined

    /**
     * The total stake of the pool, in yoctonear, from the last `get_total_staked_balance` call.
     *
     * @protected
     * @type {bigint | undefined}
     */
    this._totalStaked = undefined

    /**
     * Whether the pool owner has paused staking, from the last `is_staking_paused` call.
     *
     * @protected
     * @type {boolean | undefined}
     */
    this._paused = undefined
  }

  /**
   * Returns the share of rewards the pool keeps.
   *
   * @returns {Promise<PoolRewardFee>} The reward fee as a numerator and denominator.
   */
  async getRewardFee () {
    if (!this._rewardFee) {
      try {
        const raw = await this._view('get_reward_fee_fraction', {})

        this._rewardFee = { numerator: raw.numerator, denominator: raw.denominator }
      } catch {
        this._rewardFee = FALLBACK_REWARD_FEE
      }
    }

    return this._rewardFee
  }

  /**
   * Returns how much an account has staked and unstaked with the pool.
   *
   * @param {string} accountId - The delegator.
   * @returns {Promise<PoolDelegation>} The staked and pending amounts of the delegator.
   */
  async getDelegation (accountId) {
    const raw = await this._view('get_account', { account_id: accountId })

    return {
      staked: BigInt(raw.staked_balance),
      unstaked: BigInt(raw.unstaked_balance),
      canWithdraw: raw.can_withdraw
    }
  }

  /**
   * Returns the seat of the pool in the validator set of the current epoch.
   *
   * @returns {Promise<ValidatorSeat>} The stake and block production of the validator.
   * @throws {ValidatorNotActiveError} If the pool is not in the current validator set.
   */
  async getSeat () {
    const validators = await this._client.call('validators', [null])

    if (this._seat && this._epoch?.startHeight === validators.epoch_start_height) {
      return this._seat
    }

    const entry = validators.current_validators.find((v) => v.account_id === this._poolId)

    if (!entry) {
      throw new ValidatorNotActiveError(this._poolId)
    }

    this._epoch = { epochId: validators.epoch_id ?? '', startHeight: validators.epoch_start_height, length: validators.epoch_length ?? 43_200 }
    this._seat = {
      accountId: entry.account_id,
      stake: BigInt(entry.stake),
      expectedBlocks: entry.num_expected_blocks,
      producedBlocks: entry.num_produced_blocks
    }

    return this._seat
  }

  /**
   * Returns the total stake of the pool.
   *
   * @returns {Promise<bigint>} The yoctonear staked by every delegator together.
   */
  async getTotalStaked () {
    this._totalStaked ??= BigInt(await this._view('get_total_staked_balance', {}))

    return this._totalStaked
  }

  /**
   * Tells whether the pool currently accepts new stake.
   *
   * @returns {Promise<boolean>} True when the owner has paused staking.
   */
  async isPaused () {
    this._paused ??= await this._view('is_staking_paused', {})

    return this._paused
  }

  /** @private */
  async _view (methodName, args) {
    const result = await this._client.query({
      request_type: 'call_function',
      finality: 'optimistic',
      account_id: this._poolId,
      method_name: methodName,
      args_base64: Buffer.from(JSON.stringify(args)).toString('base64')
    })

    return JSON.parse(Buffer.from(result.result).toString())
  }
}
