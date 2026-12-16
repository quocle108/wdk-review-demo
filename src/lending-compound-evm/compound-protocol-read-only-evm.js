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

import { UnsupportedOperationError } from '@tetherto/wdk-wallet'

import CompoundProtocolEvm from './compound-protocol-evm.js'
import JumpRateModelV2, { USDT_RATE_PARAMS } from './markets/interest-rate-models.js'
import { ETHEREUM_CHAIN_ID, SEPOLIA_CHAIN_ID } from './constants.js'

/** @typedef {import('@tetherto/wdk-wallet-evm').WalletAccountReadOnlyEvm} WalletAccountReadOnlyEvm */
/** @typedef {import('./compound-protocol-evm.js').CompoundProtocolConfig} CompoundProtocolConfig */
/** @typedef {import('./markets/interest-rate-models.js').MarketRates} MarketRates */

/**
 * The sepolia deployment of the compound v2 contracts used by the integration tests.
 *
 * @type {CompoundProtocolConfig}
 */
export const SEPOLIA_CONFIG = Object.freeze({
  chainId: SEPOLIA_CHAIN_ID,
  deployment: {
    comptroller: '0x7f0Ea33d9A1A1E4A0c3D4c3a0BBc1F7aDAe2d7c4',
    priceOracle: '0x1E2c1F9cB7b7D0B9d8E86d2C64e3E4a9d2D3c4F1',
    compToken: '0x2A3d4fA29B4fDf9B8a2bE6B7A5e8cE1C04Cd2D57',
    lens: '0x6aB1F5e2d4c8a5f3E8B7D9C2B4a1E6F0c3D5e7a9'
  }
})

/**
 * The message thrown when a write method is called on a read-only protocol instance.
 *
 * @private
 * @type {string}
 */
const READ_ONLY_MESSAGE = 'This compound protocol instance is read-only and cannot send transactions.'

/**
 * A compound protocol bound to a watch-only account. Every read works; every write throws.
 */
export default class CompoundProtocolReadOnlyEvm extends CompoundProtocolEvm {
  /**
   * Creates a read-only protocol.
   *
   * @param {WalletAccountReadOnlyEvm} account - The watch-only account to read positions for.
   * @param {CompoundProtocolConfig | undefined} config - Which deployment to read from.
   */
  constructor (account, config = { chainId: ETHEREUM_CHAIN_ID }) {
    super(account, config)
  }

  /**
   * Always throws; a watch-only account can't supply.
   *
   * @returns {Promise<never>} Never resolves.
   * @throws {UnsupportedOperationError} Always.
   */
  async supply () {
    throw new UnsupportedOperationError(READ_ONLY_MESSAGE)
  }

  /**
   * Always throws; a watch-only account can't withdraw.
   *
   * @returns {Promise<never>}
   * @throws {UnsupportedOperationError} Always.
   */
  async withdraw () {
    throw new UnsupportedOperationError(READ_ONLY_MESSAGE)
  }

  /**
   * Always throws; a watch-only account can't borrow.
   *
   * @returns {Promise<never>} Never resolves.
   * @throws {UnsupportedOperationError} Always.
   */
  async borrow () {
    throw new UnsupportedOperationError(READ_ONLY_MESSAGE)
  }

  /**
   * Always throws; a watch-only account can't repay.
   *
   * @returns {Promise<never>} Never resolves.
   * @throws {UnsupportedOperationError} Always.
   */

  async repay () {
    throw new UnsupportedOperationError(READ_ONLY_MESSAGE)
  }

  /**
   * Computes the current yearly rates of a market from its on-chain balances.
   *
   * @param {string} token - The underlying token of the market.
   * @returns {Promise<MarketRates>} The supply and borrow apy and the utilization.
   */
  async getMarketRates (token) {
    const market = await this._markets.getMarket(token)

    return new JumpRateModelV2(USDT_RATE_PARAMS).rates(await market.getSnapshot())
  }
}

/**
 * A read-only protocol pinned to the sepolia deployment, so tests don't need to pass a configuration.
 * @extends CompoundProtocolReadOnlyEvm
 */
export class SepoliaCompoundProtocolReadOnly extends CompoundProtocolReadOnlyEvm {
  /**
   * Creates a read-only protocol on sepolia.
   *
   * @param {WalletAccountReadOnlyEvm} account - The watch-only account to read positions for.
   */
  constructor (account) {
    super(account, SEPOLIA_CONFIG)
  }
}
