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

import WalletAccountCosmos from './wallet-account-cosmos.js'
import { GasPriceOracle } from './utils/fees.js'

/** @typedef {import('@tetherto/wdk-wallet').FeeRates} FeeRates */
/** @typedef {import('./wallet-account-read-only-cosmos.js').CosmosWalletConfig} CosmosWalletConfig */

/**
 * The multipliers applied to the minimum gas price to build the 'normal' and 'fast' fee tiers.
 *
 * @typedef {object} CosmosFeeTierMultipliers
 * @property {number} normal - The factor for the standard tier.
 * @property {number} fast - The factor for the priority tier.
 */

/**
 * Tier multipliers used by {@link WalletManagerCosmos#getFeeRates}. Cosmos has no fee market, so the tiers
 * only scale the validator's floor price.
 *
 * @type {CosmosFeeTierMultipliers}
 */
export const FEE_TIER_MULTIPLIERS = Object.freeze({ normal: 1, fast: 2 })

/**
 * The largest account index the manager hands out. It keeps a mistyped index from producing an account
 * nobody can find again.
 *
 * @private
 * @type {number}
 */
const MAX_ACCOUNT_INDEX = 2 ** 31 - 1

/**
 * Manages the accounts derived from one seed on a cosmos-sdk chain. Accounts are cached by derivation path,
 * so asking twice for the same index returns the same instance.
 */
export default class WalletManagerCosmos extends WalletManager {
  /**
   * Creates a manager for a seed.
   *
   * @param {string | Uint8Array} seed - The bip-39 mnemonic or seed bytes all accounts derive from.
   * @param {import('./wallet-account-read-only-cosmos.js').CosmosWalletConfig} config - The chain every derived account connects to.
   */
  constructor (seed, config) {
    super(seed, config)

    /** @private */
    this._oracle = new GasPriceOracle(config.lcdUrl)
  }

  /**
   * Returns the account at a bip-44 address index.
   *
   * @param {number} [index] - The address index within the first account (default: 0).
   * @returns {Promise<WalletAccountCosmos>} The signing account derived at "m/44'/118'/0'/0/{index}".
   * @throws {RangeError} If the index is negative, or the index is past the hardened boundary.
   */
  async getAccount (index = 0) {
    if (index < 0 || index > MAX_ACCOUNT_INDEX) {
      throw new RangeError(`Account index ${index} is out of range.`)
    }

    return await this.getAccountByPath(`0'/0/${index}`)
  }

  /**
   * Returns the account at an arbitrary derivation path.
   *
   * @param {string} path - The path relative to "m/44'/118'", such as "1'/0/5".
   * @returns {Promise<WalletAccountCosmos>} The signing account for that path, created on first request.
   */
  async getAccountByPath (path) {
    if (!this._accounts[path]) {
      this._accounts[path] = new WalletAccountCosmos(this.seed, path, this._config)
    }

    return this._accounts[path]
  }

  /**
   * Returns the gas prices for the standard and priority tiers.
   *
   * @returns {Promise<import("@tetherto/wdk-wallet").FeeRates>} The two tiers, in base units per unit of gas.
   */
  async getFeeRates () {
    const floor = await this._oracle.getMinGasPrice()

    return {
      normal: floor * FEE_TIER_MULTIPLIERS.normal,
      fast: floor * FEE_TIER_MULTIPLIERS.fast
    }
  }
}
