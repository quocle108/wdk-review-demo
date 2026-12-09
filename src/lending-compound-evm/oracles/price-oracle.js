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

import { CHAINLINK_AGGREGATOR_ABI, PRICE_ORACLE_ABI } from '../abis/comptroller-abi.js'
import { MAX_PRICE_AGE_SECONDS } from '../constants.js'
import { PriceUnavailableError, StalePriceError } from '../errors.js'

/** @typedef {import('ethers').Provider} Provider */

/**
 * A usd price for a market's underlying together with where and when it was observed.
 *
 * @typedef {Object} PriceQuote
 * @property {bigint} price - The price of one whole unit of the underlying in usd, scaled by 1e18.
 * @property {number} updatedAt - The unix time, in seconds, of the price's last update.
 * @property {string} source - A short label for where the price came from.
 */

/**
 * Identifies a chainlink feed used as a second opinion on the protocol oracle.
 *
 * @typedef {Object} ChainlinkFeedConfig
 * @property {string} aggregator - The address of the chainlink aggregator proxy.
 * @property {number} heartbeatSeconds - How often the feed updates at minimum; older answers count as stale.
 */

/**
 * The largest relative gap, in basis points, accepted between the protocol oracle and the reference feed
 * before the module stops trusting the protocol price.
 *
 * @type {number}
 */
export const MAX_PRICE_DEVIATION_BPS = 300

/**
 * The basis-point denominator.
 *
 * @type {number}
 */
const BPS = 10_000

/**
 * Chainlink usd feeds for the underlyings the module cross-checks, keyed by lower-cased cToken address.
 *
 * @type {Readonly<Record<string, ChainlinkFeedConfig>>}
 */
export const REFERENCE_FEEDS = Object.freeze({
  '0xf650c3d88d12db855b8bf7d11be6c55a4e07dcc9': { aggregator: '0x3E7d1eAB13ad0104d2750B8863b489D65364e32D', heartbeatSeconds: 86_400 },
  '0x4ddc2d193948926d02f9b1fe9e1daa0718270ed5': { aggregator: '0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419', heartbeatSeconds: 3_600 }
})

/**
 * The number of decimals chainlink usd feeds answer with.
 *
 * @internal
 * @type {number}
 */
const CHAINLINK_USD_DECIMALS = 8

/**
 * A source of underlying prices for compound markets.
 *
 * @interface
 */
export class PriceSource {
  /**
   * Returns the price of a market's underlying.
   *
   * @param {string} market - The cToken address.
   * @returns {Promise<PriceQuote>} The usd price and when it was last updated.
   */
  async getPrice (market) {
    throw new TypeError('Price sources must implement getPrice.')
  }
}

/**
 * Reads prices from the oracle the comptroller itself uses, so quotes match the protocol's liquidity math.
 *
 * @implements {PriceSource}
 */
export class ComptrollerPriceSource extends PriceSource {
  /**
   * Creates a source that reads the comptroller's oracle.
   *
   * @param {string} oracle - The address of the open price feed oracle.
   * @param {Provider} provider - The provider used for eth_call.
   */
  constructor (oracle, provider) {
    super()

    /** @private */
    this._oracle = new Contract(oracle, PRICE_ORACLE_ABI, provider)
  }

  /**
   * Returns the comptroller oracle's price for a market.
   *
   * @param {string} market - The cToken address.
   * @returns {Promise<PriceQuote>} The protocol price, timestamped with the current time.
   * @throws {PriceUnavailableError} If the oracle returns zero.
   */
  async getPrice (market) {
    const price = await this._oracle.getUnderlyingPrice(market)

    if (price === 0n) {
      throw new PriceUnavailableError(market)
    }

    return { price, updatedAt: Math.floor(Date.now() / 1_000), source: 'comptroller' }
  }
}

/**
 * Reads prices from chainlink feeds. Used as an independent reference to detect a misbehaving protocol
 * oracle.
 *
 * @implements {PriceSource}
 */
export class ChainlinkPriceSource extends PriceSource {
  /**
   * Creates a chainlink source.
   *
   * @param {Provider} provider - The provider used to read the aggregators.
   * @param {Readonly<Record<string, ChainlinkFeedConfig>>} [feeds] - The feed for each market (default: the reference feeds).
   */
  constructor (provider, feeds = REFERENCE_FEEDS) {
    super()

    /** @private */
    this._provider = provider

    /** @private */
    this._feeds = feeds
  }

  /**
   * Returns the chainlink price of a market's underlying.
   *
   * @param {string} market - The cToken address.
   * @returns {Promise<PriceQuote>} The feed price, rescaled to 18 decimals.
   * @throws {PriceUnavailableError} If no feed is configured for the market.
   * @throws {StalePriceError} If the feed's last answer is older than its heartbeat.
   */
  async getPrice (market) {
    const feed = this._feeds[market.toLowerCase()]

    if (!feed) {
      throw new PriceUnavailableError(market)
    }

    const aggregator = new Contract(feed.aggregator, CHAINLINK_AGGREGATOR_ABI, this._provider)
    const [, answer, , updatedAt] = await aggregator.latestRoundData()

    if (Date.now() / 1_000 - Number(updatedAt) > Math.min(feed.heartbeatSeconds, MAX_PRICE_AGE_SECONDS * 24)) {
      throw new StalePriceError(market)
    }

    return { price: answer * 10n ** BigInt(18 - CHAINLINK_USD_DECIMALS), updatedAt: Number(updatedAt), source: 'chainlink' }
  }
}

/**
 * Combines the protocol oracle with a reference feed. It returns the protocol price, but only after checking
 * that the reference agrees within the configured tolerance.
 */
export default class CrossCheckedPriceSource extends ComptrollerPriceSource {
  /**
   * Creates a cross-checked source.
   *
   * @param {string} oracle - The address of the comptroller's oracle.
   * @param {Provider} provider - The provider shared by both sources.
   * @param {number} [maxDeviationBps] - The tolerated gap between the two prices, in basis points (default: 300).
   */
  constructor (oracle, provider, maxDeviationBps = MAX_PRICE_DEVIATION_BPS) {
    super(oracle, provider)

    /** @private */
    this._reference = new ChainlinkPriceSource(provider)

    /** @private */
    this._maxDeviationBps = maxDeviationBps
  }

  /**
   * Returns the protocol price after checking it against the reference.
   *
   * @param {string} market - The cToken address.
   * @returns {Promise<PriceQuote>} The protocol price, labelled as cross-checked.
   * @throws {PriceUnavailableError} If the two sources disagree by more than the tolerance.
   */
  async getPrice (market) {
    const [protocol, reference] = await Promise.all([super.getPrice(market), this._reference.getPrice(market)])
    const gap = protocol.price > reference.price ? protocol.price - reference.price : reference.price - protocol.price

    if (gap * BigInt(BPS) > reference.price * BigInt(this._maxDeviationBps)) {
      throw new PriceUnavailableError(market)
    }

    return { ...protocol, source: 'cross-checked' }
  }
}
