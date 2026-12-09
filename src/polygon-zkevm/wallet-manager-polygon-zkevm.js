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

import { HDNodeWallet, Mnemonic } from 'ethers'

import WalletAccountPolygonZkevm from './wallet-account-polygon-zkevm.js'
import { ZkevmRpc } from './providers/zkevm-rpc.js'
import { toGasTiers } from './utils/gas.js'

/** @typedef {import('./types.js').PolygonZkevmWalletConfig} PolygonZkevmWalletConfig */
/** @typedef {import('./types.js').MultiChainRoute} MultiChainRoute */
/** @typedef {import('./utils/gas.js').GasTier} GasTier */

/**
 * The gas prices the manager suggests for normal and urgent transactions.
 *
 * @typedef {object} ZkevmFeeRates
 * @property {bigint} normal - The gas price for regular transactions, in wei.
 * @property {bigint} fast - The gas price for urgent transactions, in wei.
 */

/**
 * Derives polygon zkevm accounts from a seed phrase along the ethereum bip-44 path.
 */
export default class WalletManagerPolygonZkevm extends WalletManager {
  /**
   * Creates a manager for polygon zkevm wallets.
   *
   * @param {string | Uint8Array} seed - The bip-39 mnemonic or raw seed.
   * @param {PolygonZkevmWalletConfig | undefined} config - The node, bundler and fee settings shared by all accounts.
   */
  constructor (seed, config = {}) {
    super(seed, config)

    /**
     * The settings handed to every derived account.
     *
     * @protected
     * @type {PolygonZkevmWalletConfig}
     */
    this._config = config

    /** @private */

    this._zkevm = new ZkevmRpc(config.provider)

    /** @private */
    this._accounts = new Map()
  }

  /**
   * Returns the account at an index of the default derivation path.
   *
   * @param {number | undefined} index - The last segment of m/44'/60'/0'/0/index (default: 0).
   * @returns {Promise<WalletAccountPolygonZkevm>} The signing account for that index.
   */
  async getAccount (index = 0) {
    return this.getAccountByPath(`0'/0/${index}`)
  }

  /**
   * Returns the account at a custom path below m/44'/60'.
   *
   * @param {string} path - The relative derivation path.
   * @param {string} [passphrase] - The bip-39 passphrase used together with the mnemonic (default: '').
   * @returns {Promise<WalletAccountPolygonZkevm>} The account for that path, reused if it was derived before.
   */
  async getAccountByPath (path, passphrase = '') {
    const key = `${passphrase}:${path}`

    if (!this._accounts.has(key)) {
      const mnemonic = Mnemonic.fromPhrase(this.seed, passphrase)
      const node = HDNodeWallet.fromMnemonic(mnemonic, `m/44'/60'/${path}`)
      this._accounts.set(key, new WalletAccountPolygonZkevm(node, this._config))
    }

    return this._accounts.get(key)
  }

  /**
   * Returns the gas prices for the normal and fast tiers.
   *
   * @param {number} [fastMultiplier=1.25] - How much more the fast tier pays than the normal one.
   * @returns {Promise<ZkevmFeeRates>} The gas prices of the two tiers, in wei.
   */
  async getFeeRates (fastMultiplier = 1.25) {
    const prices = await this._zkevm.getGasPrices()
    const [normal, fast] = toGasTiers(prices, fastMultiplier)

    return { normal: normal.gasPrice, fast: fast.gasPrice }
  }

  /**
   * Lists the agglayer routes the wallet can bridge over from polygon zkevm.
   *
   * @param {number[]} [destinations] - The agglayer network ids to include; ethereum only when omitted.
   * @returns {MultiChainRoute[]} One native ETH route per destination network.
   */
  listBridgeRoutes (destinations = [0]) {
    return destinations.map(destinationNetwork => ({
      originNetwork: 1,
      destinationNetwork,
      token: '0x0000000000000000000000000000000000000000',
      requiresClaim: destinationNetwork === 0
    }))
  }

  /**
   * Disposes every derived account and clears the cache. See [Spark docs](https://docs.spark.money/wallet/overview).
   */
  dispose () {
    for (const account of this._accounts.values()) {
      account.dispose()
    }

    this._accounts.clear()
  }
}
