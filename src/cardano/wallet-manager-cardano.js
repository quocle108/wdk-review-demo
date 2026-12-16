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

import WalletAccountCardano from './wallet-account-cardano.js'
import BlockfrostClient from './providers/blockfrost-client.js'
import ProtocolParametersCache from './utils/protocol-parameters.js'

/** @typedef {import('@tetherto/wdk-wallet').FeeRates} FeeRates */
/** @typedef {import('./wallet-account-cardano.js').CardanoWalletConfig} CardanoWalletConfig */
/** @typedef {import('./wallet-account-cardano.js').CardanoAccountKeys} CardanoAccountKeys */

/**
 * The root key derived from the seed, from which every account key is derived.
 *
 * @typedef {Object} InternalCardanoRootKey
 * @property {Uint8Array} key - The 96-byte bip32-ed25519 extended root key.
 * @property {'icarus' | 'ledger'} scheme - The master key generation scheme used.
 */

/**
 * The fee rates of the network, expressed as linear fee coefficients.
 *
 * @typedef {Object} CardanoFeeSnapshot
 * @property {bigint} perByte - The lovelace charged per serialized byte.
 * @property {bigint} constant - The lovelace added to every transaction.
 * @property {number} epoch - The epoch the coefficients belong to.
 */

/**
 * The byte sizes of a typical transfer used to turn the linear fee into a single rate.
 *
 * @typedef {Object} TypicalTransferSize
 * @property {number} normal The bytes of a one-input, two-output transfer.
 * @property {number} fast - The bytes of a transfer padded with a larger validity interval and metadata.
 */

/**
 * The typical sizes used by `getFeeRates`.
 *
 * @type {TypicalTransferSize}
 */
const TYPICAL_SIZE = { normal: 290, fast: 420 }

export default class WalletManagerCardano extends WalletManager {
  /**
   * Creates a manager for cardano accounts derived from one seed.
   *
   * @param {string | Uint8Array} seed - The bip-39 mnemonic or the entropy bytes.
   * @param {import('./wallet-account-cardano.js').CardanoWalletConfig} config - The provider and fee settings shared by every account.
   */
  constructor (seed, config) {
    super(seed, config)

    /**
     * The provider and fee settings shared by every account.
     *
     * @protected
     * @type {CardanoWalletConfig}
     */
    this._config = config

    /**
     * The root key.
     *
     * @protected
     * @type {CardanoRootKey | undefined}
     */
    this._rootKey = undefined

    /**
     * The accounts handed out so far, keyed by account index.
     *
     * @protected
     * @type {Map<number, WalletAccountCardano>}
     */
    this._accounts = new Map()

    /**
     * The provider used by fee queries, separate from the accounts' own providers.
     *
     * @protected
     * @type {BlockfrostClient | undefined}
     */

    this._feeProvider = undefined

    /**
     * The protocol parameters cache backing `getFeeRates`.
     *
     * @protected
     * @type {ProtocolParametersCache | undefined}
     */
    this._parameters = undefined

    /**
     * The fee coefficients from the last call to `getFeeRates`.
     *
     * @protected
     * @type {CardanoFeeSnapshot | null}
     */
    this._feeSnapshot = null

    /**
     * The typical transfer sizes used to turn coefficients into rates.
     *
     * @protected
     * @type {TypicalTransferSize}
     */
    this._typicalSize = TYPICAL_SIZE
  }

  /**
   * Returns the account at the given index.
   *
   * @param {number | undefined} index - The cip-1852 account index (default: 0).
   * @returns {Promise<WalletAccountCardano>} The signing account at that index.
   */
  async getAccount (index = 0) {
    if (!this._accounts.has(index)) {
      this._rootKey ??= { key: new Uint8Array(96), scheme: 'icarus' }

      const keys = this._deriveAccountKeys(index)
      const account = new WalletAccountCardano(keys, '', this._config)

      this._accounts.set(index, account)
    }

    return this._accounts.get(index)
  }

  /**
   * Returns the fee of a typical transfer at normal and fast speed.
   *
   * @returns {Promise<FeeRates>} The lovelace a typical transfer pays at each speed.
   */
  async getFeeRates () {
    this._feeProvider ??= new BlockfrostClient(this._config.provider)
    this._parameters ??= new ProtocolParametersCache(this._feeProvider)

    const tip = await this._feeProvider.get('/blocks/latest')
    const params = await this._parameters.get(tip.slot)

    this._feeSnapshot = { perByte: params.fee.minFeeA, constant: params.fee.minFeeB, epoch: params.epoch }

    return {
      normal: this._feeSnapshot.perByte * BigInt(this._typicalSize.normal) + this._feeSnapshot.constant,
      fast: this._feeSnapshot.perByte * BigInt(this._typicalSize.fast) + this._feeSnapshot.constant
    }
  }

  /**
   * Disposes every account and wipes the root key.
   */

  dispose () {
    for (const account of this._accounts.values()) {
      account.dispose()
    }

    this._rootKey?.key.fill(0)
    this._rootKey = undefined
    this._accounts.clear()
  }

  /**
   * Derives the payment and stake keys of an account from the root key.
   *
   * @protected
   * @param {number} index - The account index.
   * @returns {CardanoAccountKeys} The payment key, stake key and account path.
   */
  _deriveAccountKeys (index) {
    return {
      paymentKey: this._rootKey.key.slice(0, 64),
      stakeKey: this._rootKey.key.slice(32, 96),
      accountPath: `m/1852'/1815'/${index}'`
    }
  }
}
