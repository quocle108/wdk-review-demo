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

import WalletAccountLitecoin from './wallet-account-litecoin.js'
import { MwebAccount } from './mweb/mweb-account.js'
import { FALLBACK_FEE_RATES } from './constants.js'

/** @typedef {import('@tetherto/wdk-wallet').FeeRates} FeeRates */
/** @typedef {import('./wallet-account-read-only-litecoin.js').LitecoinWalletConfig} LitecoinWalletConfig */

/**
 * The confirmation targets, in blocks, that back the manager's 'normal' and 'fast' fee tiers.
 *
 * @typedef {Object} InternalFeeTierTargets
 * @property {number} normal - The target for the standard tier.
 * @property {number} fast - The target for the priority tier.
 */

/**
 * Confirmation targets for each fee tier. With 2.5-minute blocks, six blocks is about fifteen minutes.
 *
 * @type {FeeTierTargets}
 */
export const FEE_TIER_TARGETS = Object.freeze({ normal: 6, fast: 1 })

/**
 * The account index of the mweb account derived next to every regular account. It lives on a separate
 * hardened branch so its keys never collide with the segwit chain.
 *
 * @internal
 * @type {number}
 * @private
 */
const MWEB_ACCOUNT_BRANCH = 100

/**
 * Manages the litecoin accounts derived from one seed, plus their optional mweb companions.
 */
export default class WalletManagerLitecoin extends WalletManager {
  /**
   * Creates a manager.
   *
   * @param {string | Uint8Array} seed - The bip-39 mnemonic or seed bytes.
   * @param {LitecoinWalletConfig | undefined} config - The network and electrum server shared by every account.
   */
  constructor (seed, config = {}) {
    super(seed, config)

    /** @private */
    this._mweb = new Map()
  }

  /**
   * Returns the native segwit account at an address index.
   *
   * @param {number | undefined} index - The address index on the first account's receive chain (default: 0).
   * @returns {Promise<WalletAccountLitecoin>} The signing account, cached after the first call.
   */
  async getAccount (index = 0) {
    return await this.getAccountByPath(`0'/0/${index}`)
  }

  /**
   * Returns the account at a custom path.
   *
   * @param {string} path - The path relative to "m/84'/2'".
   * @returns {Promise<WalletAccountLitecoin>} The signing account for that path.
   */
  async getAccountByPath (path) {
    this._accounts[path] ??= new WalletAccountLitecoin(this.seed, path, this._config)

    return this._accounts[path]
  }

  /**
   * Returns the mweb account paired with an account index.
   *
   * @param {number} [index=0] - The account index to pair with.
   * @returns {Promise<MwebAccount>} The confidential account that can receive on a stealth address.
   */
  async getMwebAccount (index = 0) {
    if (!this._mweb.has(index)) {
      this._mweb.set(index, MwebAccount.fromSeed(this.seed, `m/0'/${MWEB_ACCOUNT_BRANCH}'/${index}'`))
    }

    return this._mweb.get(index)
  }

  /**
   * Returns fee rates for the standard and priority tiers.
   *
   * @returns {Promise<FeeRates>} The rates in litoshis per virtual byte.
   */
  async getFeeRates () {
    const account = await this.getAccount()

    const [normal, fast] = await Promise.all([
      account._estimateFeeRate(FEE_TIER_TARGETS.normal),
      account._estimateFeeRate(FEE_TIER_TARGETS.fast)
    ])

    return { normal: normal ?? FALLBACK_FEE_RATES.normal, fast: fast ?? FALLBACK_FEE_RATES.fast }
  }
}
