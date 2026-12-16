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

import { Contract } from 'ethers'

import { COMPTROLLER_REWARDS_ABI } from '../abis/comptroller-abi.js'
import { ERC20_ABI } from '../abis/ctoken-abi.js'
import { NoRewardsAccruedError } from '../errors.js'

/** @typedef {import('ethers').Provider} Provider */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet-evm').WalletAccountEvm} WalletAccountEvm */

/**
 * Where an account's reward tokens currently sit, split between unclaimed and claimed.
 *
 * @typedef {Object} CachedRewardBalance
 * @property {bigint} accrued - Rewards earned but not yet claimed, in the reward token's smallest unit.
 * @property {bigint} wallet - Rewards already sitting in the account's wallet.
 */

/**
 * The emission rate of the reward token on one market for each side of the book.
 *
 * @typedef {Object} RewardSpeeds
 * @property {bigint} supply - Reward tokens distributed per block to the market's suppliers.
 * @property {bigint} borrow - Reward tokens distributed per block to the market's borrowers.
 */

/**
 * @type {bigint}
 */
export const MIN_CLAIMABLE_REWARD = 10n ** 15n

/**
 * The most markets passed to a single claimComp call, to keep the transaction under the block gas limit.
 *
 * @internal
 * @type {number}
 */
const MAX_MARKETS_PER_CLAIM = 20

/** @type {number} */
export const COMP_DECIMALS = 18

/**
 * Reads reward balances and speeds. It needs only a provider, so it works for watch-only accounts.
 */
export class RewardsReader extends Contract {
  /**
   * Creates a reader bound to a comptroller.
   *
   * @param {string} comptroller - The comptroller's address.
   * @param {string} rewardToken - The address of the reward token.
   * @param {import('ethers').Provider} provider - The provider used for reads.
   */
  constructor (comptroller, rewardToken, provider) {
    super(comptroller, COMPTROLLER_REWARDS_ABI, provider)

    /**
     * The erc-20 contract of the reward token, used to read what an account already holds.
     *
     * @protected
     * @type {Contract}
     */
    this._rewardToken = new Contract(rewardToken, ERC20_ABI, provider)
  }

  /**
   * Returns the rewards an account has earned and already holds.
   *
   * @param {string} account - The account address.
   * @returns {Promise<{ accrued: bigint, wallet: bigint }>} The unclaimed and the claimed reward amounts.
   */
  async getRewardBalance (account) {
    const [accrued, wallet] = await Promise.all([this.compAccrued(account), this._rewardToken.balanceOf(account)])

    return { accrued, wallet }
  }

  /**
   * Returns how fast a market pays rewards.
   *
   * @param {string} market - The cToken address.
   * @returns {Promise<RewardSpeeds>} The per-block supply and borrow reward speeds.
   */
  async getSpeeds (market) {
    const [supply, borrow] = await Promise.all([this.compSupplySpeeds(market), this.compBorrowSpeeds(market)])

    return { supply, borrow }
  }
}

/**
 * Claims rewards on behalf of a signing account.
 * @extends RewardsReader
 */
export class RewardsClaimer extends RewardsReader {
  /**
   * Creates a claimer for an account.
   *
   * @param {string} comptroller - The comptroller's address.
   * @param {string} rewardToken - The address of the reward token.
   * @param {WalletAccountEvm} account - The account that signs the claim.
   */
  constructor (comptroller, rewardToken, account) {
    super(comptroller, rewardToken, account._provider)

    /** @private */

    this._account = account
  }

  /**
   * Claims rewards from the given markets.
   *
   * @param {string[]} markets - The cToken addresses to claim from.
   * @returns {Promise<TransactionResult[]>} One result per claim transaction; large market lists are split.
   * @throws {NoRewardsAccruedError} If the accrued amount is below the claim threshold.
   */
  async claim (markets) {
    const address = await this._account.getAddress()
    const { accrued } = await this.getRewardBalance(address)

    if (accrued < MIN_CLAIMABLE_REWARD) {
      throw new NoRewardsAccruedError(address)
    }

    const results = []

    for (let i = 0; i < markets.length; i += MAX_MARKETS_PER_CLAIM) {
      const data = this.interface.encodeFunctionData('claimComp(address,address[])', [address, markets.slice(i, i + MAX_MARKETS_PER_CLAIM)])

      results.push(await this._account.sendTransaction({ to: this.target, data, value: 0 }))
    }

    return results
  }
}

/**
 * A claimer that skips the threshold check. Meant for scripted sweeps where the caller has already decided
 * the claim is worth the gas. See https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki for details.
 */
export default class UnconditionalRewardsClaimer extends RewardsClaimer {
  /**
   * Claims from the given markets regardless of the accrued amount.
   *
   * @param {string[]} markets - The cToken addresses to claim from.
   * @returns {Promise<TransactionResult[]>} One result per claim transaction.
   */
  async claim (markets) {
    const address = await this._account.getAddress()
    const data = this.interface.encodeFunctionData('claimComp(address,address[])', [address, markets])

    return [await this._account.sendTransaction({ to: this.target, data, value: 0 })]
  }
}
