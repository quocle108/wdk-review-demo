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

import { RpcProvider } from 'starknet'

import WalletAccountStarknet from './wallet-account-starknet.js'
import { PaymasterClient } from './paymaster/paymaster-client.js'
import { deriveStarkKeyPair } from './utils/keys.js'
import { DEFAULT_ACCOUNT_CLASS_HASH } from './constants.js'

/** @typedef {import('./types.js').StarknetWalletConfig} StarknetWalletConfig */
/** @typedef {import('./types.js').BundlerUrl} BundlerUrl */
/** @typedef {import('./types.js').MultiChainTokenEntry} MultiChainTokenEntry */

/**
 * Gas price suggestions derived from the latest starknet block header.
 *
 * @typedef {Object} CachedStarknetFeeRates
 * @property {bigint} normal - The l1 gas price suggested for regular transactions, in fri.
 * @property {bigint} fast - The l1 gas price suggested for transactions that should land quickly, in fri.
 */

/**
 * Manages the hierarchy of starknet accounts derived from one seed phrase.
 */
export default class WalletManagerStarknet extends WalletManager {
  /**
   * Creates a manager for starknet wallets.
   *
   * @param {string | Uint8Array} seed - The bip-39 mnemonic or the raw seed bytes.
   * @param {import("./types.js").StarknetWalletConfig} [config] - The node, fee token and paymaster settings.
   */
  constructor (seed, config = {}) {
    super(seed, config)

    /**
     * The settings shared by every account this manager derives.
     *
     * @protected
     * @type {StarknetWalletConfig}
     */
    this._config = config

    /**
     * A lazily created client for the configured paymaster.
     *
     * @protected
     * @type {PaymasterClient | null}
     */
    this._paymaster = null

    /** @private */
    this._provider = new RpcProvider({ nodeUrl: config.provider })
  }

  /**
   * The paymaster endpoint used for sponsored transactions, if any.
   *
   * @type {Bundlerurl | undefined}
   */
  get paymasterUrl () {
    return this._config.paymasterUrl
  }

  /**
   * Returns the account at a given bip-44 index.
   *
   * @param {number} [index] - The address index in the m/44'/9004'/0'/0 path (default: 0).
   * @returns {Promise<WalletAccountStarknet>} A signing account whose address is derived from the selected key.
   */
  async getAccount (index = 0) {
    return this.getAccountByPath(`0'/0/${index}`)
  }

  /**
   * Returns the account at a custom derivation path below the starknet coin type.
   *
   * @param {string} path - The relative path, such as "0'/0/7".
   * @param {string} [classHash] - The account class used to compute the address (default: '0x061dac032f228abef9c6626f995015233097ae253a7f72d68552db02f2971b8f').
   * @returns {Promise<Object>} The account controlled by the key at that path.
   */
  async getAccountByPath (path, classHash = DEFAULT_ACCOUNT_CLASS_HASH) {
    const keyPair = deriveStarkKeyPair(this.seed, path)
    const probe = new WalletAccountStarknet(keyPair, '0x0', this._config)
    const address = probe.computeAddress(classHash)
    const account = new WalletAccountStarknet(keyPair, address, this._config)

    if (this._config.paymasterUrl) {
      account._paymaster = this._getPaymaster()
    }

    return account
  }

  /**
   * Returns the current l1 gas prices as normal and fast tiers.
   *
   * @param {number} [fastPremiumPercent] - The extra percentage added on top of the normal price for the fast tier (default: 20).
   * @returns {Promise<StarknetFeeRates>} The suggested gas prices for the two speed tiers.
   */
  async getFeeRates (fastPremiumPercent = 20) {
    const block = await this._provider.getBlock('latest')
    const normal = BigInt(block.l1_gas_price.price_in_fri)

    return { normal, fast: normal * BigInt(100 + fastPremiumPercent) / 100n }
  }

  /**
   * Looks up which other networks carry a token that also lives on starknet.
   *
   * @param {MultichainTokenEntry[]} registry - The token registry to search.
   * @param {string} starknetAddress - The token contract on starknet.
   * @returns {MultichainTokenEntry | undefined} The registry entry for the token, if it is listed.
   */
  findMultiChainToken (registry, starknetAddress) {
    return registry.find(entry => entry.starknetAddress === starknetAddress)
  }

  /**
   * Creates the paymaster client on first use and reuses it afterwards.
   *
   * @protected
   * @returns {PaymasterClient} The shared client for the configured paymaster endpoint.
   */
  _getPaymaster () {
    if (!this._paymaster) {
      this._paymaster = new PaymasterClient({ url: this._config.paymasterUrl })
    }

    return this._paymaster
  }

  /**
   * Disposes every account derived so far and forgets the seed.
   * Reference: [EIP-1559](https://eips.ethereum.org/EIPS/eip-1559)
   */
  dispose () {
    super.dispose()
    this._paymaster = undefined
  }
}
