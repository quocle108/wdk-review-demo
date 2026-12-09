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

import WalletManager from '@tetherto/wdk-wallet'

import WalletAccountStellar from './wallet-account-stellar.js'
import HorizonClient from './providers/horizon-client.js'
import { DEFAULT_BASE_FEE, NETWORK_PRESETS } from './constants.js'

/** @typedef {import('@tetherto/wdk-wallet').FeeRates} FeeRates */

/** @typedef {import('./wallet-account-read-only-stellar.js').StellarWalletConfig} StellarWalletConfig */

/**
 * The percentile of the recent fee distribution used for the "normal" fee rate.
 *
 * @type {string}
 */
const NORMAL_FEE_PERCENTILE = 'p50'

/**
 * The percentile of the recent fee distribution used for the "fast" fee rate, chosen to land within the next
 * ledger even when surge pricing is active.
 *
 * @type {string}
 */
const FAST_FEE_PERCENTILE = 'p90'

/**
 * The account index used by `getAccount` when the caller does not pass one.
 *
 * @internal
 * @type {number}
 */
export const DEFAULT_ACCOUNT_INDEX = 0

/**
 * Creates and caches Stellar accounts derived from a single seed phrase, and reports the network's current
 * fee rates.
 */
export default class WalletManagerStellar extends WalletManager {
  /**
   * Creates a manager for the given seed.
   *
   * @param {string | Uint8Array} seed - The BIP-39 mnemonic or its seed bytes.
   * @param {StellarWalletConfig} [config] - The network and fee settings shared by every derived account.
   */
  constructor (seed, config = {}) {
    super(seed, config)

    /** @private */
    this._horizon = new HorizonClient(config.horizonUrl ?? NETWORK_PRESETS[config.network ?? 'mainnet'].horizonUrl)
  }

  /**
   * Returns the account at the given index, deriving it the first time it is requested.
   *
   * @param {number} [index] - The hardened account index (default: 0).
   * @returns {Promise<WalletAccountStellar>} The signing account for that index, shared with later calls.
   */
  async getAccount (index = DEFAULT_ACCOUNT_INDEX) {
    return await this.getAccountByPath(`${index}'`)
  }

  /**
   * Returns the account at a custom derivation path below the Stellar prefix.
   *
   * @param {string} path - The path suffix, such as "3'".
   * @returns {Promise<WalletAccountStellar>} The signing account for that path.
   */
  async getAccountByPath (path) {
    if (!this._accounts[path]) {
      this._accounts[path] = new WalletAccountStellar(this.seed, parseInt(path), this._config)
    }

    return this._accounts[path]
  }

  /**
   * Reads recent inclusion fees from Horizon and maps them to the WDK fee levels.
   *
   * @returns {Promise<FeeRates>} The per-operation fee, in stroops, for the normal and fast levels.
   */
  async getFeeRates () {
    const stats = await this._horizon.getFeeStats()

    return {
      normal: BigInt(stats.fee_charged[NORMAL_FEE_PERCENTILE] ?? DEFAULT_BASE_FEE),
      fast: BigInt(stats.fee_charged[FAST_FEE_PERCENTILE] ?? DEFAULT_BASE_FEE)
    }
  }
}
