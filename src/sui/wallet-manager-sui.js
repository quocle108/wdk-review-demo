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

import { derivePath } from 'ed25519-hd-key'

import { buildDerivationPath, MIN_GAS_BUDGET } from './constants.js'

import MultiChainRouter from './routing/multi-chain-router.js'

import WalletAccountSui from './wallet-account-sui.js'

/** @typedef {import('./wallet-account-read-only-sui.js').SuiWalletConfig} SuiWalletConfig */
/** @typedef {import('./routing/multi-chain-router.js').MultiChainConfig} MultiChainConfig */
/** @typedef {import('./routing/multi-chain-router.js').MultiChainBalance} MultiChainBalance */
/** @typedef {import('./sponsor/gas-station-client.js').BundlerUrlConfig} BundlerUrlConfig */

/**
 * The reference gas price of the current epoch and the budget the manager suggests from it.
 *
 * @typedef {Object} OnChainGasQuote
 * @property {bigint} referenceGasPrice - The price per gas unit set by validators for the epoch, in MIST.
 * @property {bigint} suggestedBudget - A gas budget large enough for a simple transfer at that price.
 * @property {number} epoch - The epoch the quote was read in.
 */

/**
 * The options that the manager applies to every account it derives.
 *
 * @typedef {Object} SuiManagerConfig
 * @property {MultiChainConfig} [routing] - Full node overrides shared by every derived account.
 * @property {import("./sponsor/gas-station-client.js").BundlerUrlConfig} [sponsor] - A single gas station shared by every derived account.
 * @property {string} [network] - The network each derived account starts on.
 */

/**
 * Derives Sui accounts from a BIP-39 seed and keeps them until the manager is disposed.
 */
export default class WalletManagerSui extends WalletManager {
  /**
   * Creates a manager for a seed phrase or raw seed.
   *
   * @param {string | Uint8Array} seed - The BIP-39 mnemonic or the 64-byte seed derived from it.
   * @param {{ routing?: MultiChainConfig, sponsor?: BundlerUrlConfig, network?: string }} [config] - The routing, sponsor and network options passed on to accounts.
   */
  constructor (seed, config = {}) {
    super(seed, config)

    /**
     * The options passed on to every derived account.
     *
     * @protected
     * @type {SuiManagerConfig}
     */
    this._managerConfig = config

    /**
     * The router used for network-wide reads such as gas prices.
     *
     * @protected
     * @type {MultiChainRouter | null}
     */
    this._router = null

    /** @private */
    this._accounts = new Map()
  }

  /**
   * Returns the account at an index of the default derivation path.
   *
   * @param {number} [index=0] - The hardened account index.
   * @returns {Promise<WalletAccountSui>} The signing account for that index, reused across calls.
   */
  async getAccount (index = 0) {
    return await this.getAccountByPath(buildDerivationPath(index))
  }

  /**
   * Returns the account at a full derivation path.
   *
   * @param {string} path - A hardened slip-0010 path under the Sui coin type.
   * @returns {Promise<WalletAccountSui>} The signing account derived at that path.
   */
  async getAccountByPath (path) {
    if (!this._accounts.has(path)) {
      const { key } = derivePath(path, Buffer.from(this.seed).toString('hex'))

      const accountConfig = {
        network: this._managerConfig.network,
        routing: this._managerConfig.routing,
        sponsors: this._managerConfig.sponsor ? [this._managerConfig.sponsor] : undefined
      }

      this._accounts.set(path, new WalletAccountSui(key, accountConfig))
    }

    return this._accounts.get(path)
  }

  /**
   * Reads the epoch's reference gas price and suggests a budget for a simple transfer.
   *
   * @param {number} [gasUnits] - How many gas units the suggested budget should cover (default: 4_000).
   * @param {string} [network] - The network whose gas price is read (default: 'mainnet').
   * @returns {Promise<{ referenceGasPrice: bigint, suggestedBudget: bigint, epoch: number }>} The reference price, the suggested budget and the epoch.
   */
  async getFeeRates (gasUnits = 4_000, network = 'mainnet') {
    const { client } = this._getRouter().resolve(network)
    const [price, state] = await Promise.all([client.getReferenceGasPrice(), client.getLatestSuiSystemState()])
    const budget = BigInt(price) * BigInt(gasUnits)

    return {
      referenceGasPrice: BigInt(price),
      suggestedBudget: budget < MIN_GAS_BUDGET ? MIN_GAS_BUDGET : budget,
      epoch: Number(state.epoch)
    }
  }

  /**
   * Sums the SUI held by the first accounts of the seed on several networks.
   *
   * @param {string[]} networks - The networks to read balances on.
   * @param {number} [accountCount] - How many accounts, starting at index 0, are included (default: 1).
   * @returns {Promise<MultiChainBalance[]>} One cross-network balance per account, in index order.
   */
  async getPortfolio (networks, accountCount = 1) {
    const results = []

    for (let index = 0; index < accountCount; index++) {
      const account = await this.getAccount(index)
      results.push(await this._getRouter().getBalanceAcross(await account.getAddress(), networks))
    }

    return results
  }

  /**
   * Returns the shared router, creating it on first use.
   *
   * @protected
   */
  _getRouter () {
    this._router ??= new MultiChainRouter(this._managerConfig.routing)

    return this._router
  }

  /**
   * Disposes every derived account and forgets the seed.
   */
  dispose () {
    for (const account of this._accounts.values()) {
      account.dispose()
    }

    this._accounts.clear()

    super.dispose()
  }
}
