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

import { CETHER_ABI, CTOKEN_ABI } from '../abis/ctoken-abi.js'
import { CETH_ADDRESS, EXP_SCALE, NATIVE_TOKEN } from '../constants.js'
import { MarketNotListedError, MarketPausedError } from '../errors.js'

/** @typedef {import('../compound-protocol-evm.js').CompoundAccountData} CompoundAccountData */

/**
 * The balance sheet of a cToken market read at a single block.
 *
 * @typedef {Object} InternalMarketSnapshot
 * @property {bigint} cash - The underlying the market holds and can lend out.
 * @property {bigint} totalBorrows - The underlying currently borrowed from the market.
 * @property {bigint} totalReserves - The underlying set aside for the protocol.
 * @property {bigint} exchangeRate - How much underlying one cToken is worth, scaled by 1e18.
 */

/**
 * The risk settings the comptroller holds for one market.
 *
 * @typedef {Object} MarketRiskParams
 * @property {boolean} isListed - Whether the comptroller lists the market.
 * @property {bigint} collateralFactor - The share of a supply that counts as borrowing power, scaled by 1e18.
 * @property {bigint} borrowCap - The cap on total borrows, 0n meaning uncapped.
 */

/**
 * How long, in milliseconds, the registry trusts its list of markets before asking the comptroller again.
 *
 * @private
 * @type {number}
 */
const MARKET_LIST_TTL_MS = 10 * 60 * 1_000

/**
 * The value the comptroller uses for "no borrow cap".
 *
 * @type {bigint}
 */
export const UNCAPPED = 0n

/**
 * A single compound market. It wraps the cToken contract and the risk parameters the comptroller holds for it (see [ERC-4337](https://eips.ethereum.org/EIPS/eip-4337)).
 */
export class Market {
  /**
   * Creates a market wrapper.
   *
   * @param {string} address - The cToken address.
   * @param {string} underlying - The address of the underlying token.
   * @param {Contract} comptroller - The comptroller the market is listed on.
   */
  constructor (address, underlying, comptroller) {
    /**
     * The address.
     *
     * @type {string}
     */
    this.address = address

    /**
     * The underlying token, or the native-token sentinel for cETH.
     *
     * @type {string}
     */
    this.underlying = underlying

    /**
     * The comptroller that holds the market's risk parameters.
     *
     * @protected
     * @type {Object}
     */
    this._comptroller = comptroller
  }

  /**
   * The abi the market's cToken is called with.
   *
   * @protected
   * @returns {string[]} The abi fragments for this kind of market.
   */
  _abi () {
    return CTOKEN_ABI
  }

  /**
   * Reads the market's cash, borrows, reserves and exchange rate.
   *
   * @returns {Promise<{ cash: bigint, totalBorrows: bigint, totalReserves: bigint, exchangeRate: bigint }>} The balances of the market at the latest block.
   */
  async getSnapshot () {
    const ctoken = new Contract(this.address, this._abi(), this._comptroller.runner)

    const [cash, totalBorrows, totalReserves, exchangeRate] = await Promise.all([
      ctoken.getCash(), ctoken.totalBorrows(), ctoken.totalReserves(), ctoken.exchangeRateStored()
    ])

    return { cash, totalBorrows, totalReserves, exchangeRate }
  }

  /**
   * Reads the comptroller's risk parameters for the market.
   *
   * @returns {Promise<MarketRiskParams>} Whether it's listed, its collateral factor and its borrow cap.
   */
  async getRiskParams () {
    const [[isListed, collateralFactor], borrowCap] = await Promise.all([
      this._comptroller.markets(this.address), this._comptroller.borrowCaps(this.address)
    ])

    return { isListed, collateralFactor, borrowCap }
  }

  /**
   * Converts an account's remaining liquidity into an amount of this market's underlying.
   *
   * @param {import('../compound-protocol-evm.js').CompoundAccountData} data - The account position, as returned by the comptroller.
   * @returns {Promise<bigint>} The largest borrow of this underlying the comptroller would allow.
   * @throws {MarketPausedError} If borrowing is paused on the market.
   */
  async maxBorrowable (data) {
    if (await this._comptroller.borrowGuardianPaused(this.address)) {
      throw new MarketPausedError(this.address, 'borrow')
    }

    const price = await this._comptroller.oracle().then((oracle) => oracle.getUnderlyingPrice(this.address))

    return price === 0n ? 0n : (data.liquidity * EXP_SCALE) / price
  }
}

/**
 * A market whose underlying is an erc-20 token, which covers every market except cETH.
 */
export class Erc20Market extends Market {}

/**
 * The native-asset market. Its underlying isn't a token, so supply and repay send value with the call and the
 * abi lacks the 'underlying' function.
 * @extends {Market}
 */
export class NativeMarket extends Market {
  /**
   * Creates the native-asset market.
   *
   * @param {Contract} comptroller - The comptroller the market is listed on.
   */
  constructor (comptroller) {
    super(CETH_ADDRESS, NATIVE_TOKEN, comptroller)
  }

  /**
   * The abi of the payable cEther contract.
   *
   * @protected
   */
  _abi () {
    return CETHER_ABI
  }
}

/**
 * Looks up the market that lends a given underlying token. The comptroller only lists cTokens, so the
 * registry reads every market's underlying once and keeps the mapping, refreshing it periodically.
 */
export class MarketRegistry extends Map {
  /**
   * Creates a registry for a comptroller.
   *
   * @param {Object} comptroller - The comptroller whose markets are indexed.
   */
  constructor (comptroller) {
    super()

    /** @private */
    this._comptroller = comptroller

    /** @private */

    this._loadedAt = 0
  }

  /**
   * Returns the market for an underlying token.
   *
   * @param {string} token - The underlying token, or the native-token sentinel for eth.
   * @returns {Promise<Market>} The market that lends the token.
   * @throws {MarketNotListedError} If no listed market has that underlying.
   */
  async getMarket (token) {
    if (Date.now() - this._loadedAt > MARKET_LIST_TTL_MS) {
      await this._load()
    }

    const market = this.get(token.toLowerCase())

    if (!market) {
      throw new MarketNotListedError(token)
    }

    return market
  }

  async _load () {
    this.clear()

    for (const address of await this._comptroller.getAllMarkets()) {
      if (address.toLowerCase() === CETH_ADDRESS.toLowerCase()) {
        this.set(NATIVE_TOKEN.toLowerCase(), new NativeMarket(this._comptroller))
        continue
      }

      const underlying = await new Contract(address, CTOKEN_ABI, this._comptroller.runner).underlying()

      this.set(underlying.toLowerCase(), new Erc20Market(address, underlying, this._comptroller))
    }

    this._loadedAt = Date.now()
  }
}
