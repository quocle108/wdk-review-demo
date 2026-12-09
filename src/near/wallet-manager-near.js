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

import WalletManager from '@tetherto/wdk-wallet'

import WalletAccountNear from './wallet-account-near.js'
import NearRpcClient from './providers/rpc-client.js'

/** @typedef {import('./wallet-account-near.js').NearWalletConfig} NearWalletConfig */
/** @typedef {import('@tetherto/wdk-wallet').FeeRates} FeeRates */

/**
 * The gas price snapshot the manager turns into fee rates.
 *
 * @typedef {Object} NearGasPriceSnapshot
 * @property {bigint} gasPrice - The price of one gas unit, in yoctonear.
 * @property {number} blockHeight - The block the price was read at.
 * @property {number} fetchedAt - When the price was read, in milliseconds since the epoch.
 */

/**
 * The multipliers applied to the base gas price to build the normal and fast fee tiers.
 *
 * @typedef {Object} InternalNearFeeTierMultipliers
 * @property {bigint} normal - The multiplier, in percent, for the normal tier.
 * @property {bigint} fast - The multiplier, in percent, for the fast tier.
 */

/**
 * The fee tier multipliers used by `getFeeRates`.
 *
 * @type {NearFeeTierMultipliers}
 */
const FEE_TIERS = { normal: 100n, fast: 120n }

/**
 * The number of milliseconds a gas price snapshot remains usable.
 *
 * @private
 * @type {number}
 */
const GAS_PRICE_TTL = 10_000

export default class WalletManagerNear extends WalletManager {
  /**
   * Creates a manager that derives near accounts from a seed phrase.
   *
   * @param {string | Uint8Array} seed - The bip-39 mnemonic or seed bytes.
   * @param {NearWalletConfig} [config] - The settings shared by every account of the manager.
   */
  constructor (seed, config = {}) {
    super(seed, config)

    /**
     * The settings passed to every derived account.
     *
     * @protected
     * @type {import('./wallet-account-near.js').NearWalletConfig}
     */
    this._config = config

    /**
     * The accounts created so far, keyed by index.
     *
     * @protected
     * @type {Map<number, WalletAccountNear>}
     */
    this._accounts = new Map()

    /**
     * A client shared by every fee query of the manager.
     *
     * @protected
     * @type {NearRpcClient | null}
     */
    this._feeClient = null

    /**
     * The last gas price read from the network.
     *
     * @protected
     * @type {NearGasPriceSnapshot | undefined}
     */
    this._gasPrice = undefined

    /**
     * The multipliers used to turn the gas price into fee tiers.
     *
     * @protected
     * @type {{ normal: bigint, fast: bigint }}
     */
    this._tiers = FEE_TIERS

    /**
     * The identifier of the network reported by the node, read when fees are first requested.
     *
     * @protected
     * @type {string | undefined}
     */
    this._chainId = undefined
  }

  /**
   * Returns the account at the given index, creating it on first access.
   *
   * @param {number} [index=0] - The index of the account in the derivation path.
   * @returns {Promise<WalletAccountNear>} The signing account at that index.
   */
  async getAccount (index = 0) {
    if (!this._accounts.has(index)) {
      this._accounts.set(index, new WalletAccountNear(this.seed, index, this._config))
    }

    return this._accounts.get(index)
  }

  /**
   * Returns the current fee rates of the network.
   *
   * @returns {Promise<FeeRates>} The normal and fast gas prices, in yoctonear per gas unit.
   */
  async getFeeRates () {
    const snapshot = await this._getGasPrice()

    return {
      normal: snapshot.gasPrice * this._tiers.normal / 100n,
      fast: snapshot.gasPrice * this._tiers.fast / 100n
    }
  }

  /**
   * Disposes every account and drops the stored fee data.
   */

  dispose () {
    for (const account of this._accounts.values()) {
      account.dispose()
    }

    this._accounts.clear()
    this._gasPrice = undefined
  }

  /**
   * Reads the gas price, reusing the last snapshot while it is fresh.
   *
   * @protected
   * @returns {Promise<NearGasPriceSnapshot>} The current gas price and the block it was read at.
   */
  async _getGasPrice () {
    if (this._gasPrice && Date.now() - this._gasPrice.fetchedAt < GAS_PRICE_TTL) {
      return this._gasPrice
    }

    this._feeClient ??= new NearRpcClient(this._config.provider)

    const status = await this._feeClient.getStatus()
    const { gas_price: gasPrice } = await this._feeClient.call('gas_price', [null])

    this._chainId = status.chainId
    this._gasPrice = { gasPrice: BigInt(gasPrice), blockHeight: status.latestBlockHeight, fetchedAt: Date.now() }

    return this._gasPrice
  }
}
