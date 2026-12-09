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

import RouteCache from '../routes/route-cache.js'
import { NoRouteFoundError, PriceImpactTooHighError } from '../errors.js'

/** @typedef {import('../providers/jupiter-api-client.js').default} JupiterApiClient */
/** @typedef {import('../routes/route-cache.js').RoutePlanStep} RoutePlanStep */

/**
 * A quote returned by the jupiter `/quote` endpoint, with amounts parsed.
 *
 * @typedef {Object} JupiterQuote
 * @property {string} inputMint - The mint the wallet pays with.
 * @property {string} outputMint - The mint the wallet receives.
 * @property {bigint} inAmount - The input amount in base units.
 * @property {bigint} outAmount - The expected output amount in base units.
 * @property {bigint} otherAmountThreshold - The minimum output after slippage.
 * @property {number} priceImpactPct - The price impact of the route, in percent.
 * @property {bigint} networkFee - The estimated network fee in lamports, including priority fees.
 * @property {RoutePlanStep[]} routePlan - The amm hops the trade goes through.
 * @property {unknown} raw - The untouched api response, needed to build the swap transaction.
 */

/**
 * The key that identifies a quote request.
 *
 * @typedef {object} QuoteRequestKey
 * @property {string} inputMint - The mint to sell.
 * @property {string} outputMint - The mint to buy.
 * @property {bigint} amount - The amount to sell.
 */

/**
 * The freshness rules for stored quotes.
 *
 * @typedef {Object} QuoteFreshness
 * @property {number} maxAgeMs - How long a quote may be reused.
 * @property {number} maxSlotLag - How many slots old the quote's context may be.
 */

/**
 * The freshness rules used by default; quotes go stale quickly on solana.
 *
 * @private
 * @type {QuoteFreshness}
 */
const QUOTE_FRESHNESS = { maxAgeMs: 4_000, maxSlotLag: 10 }

/**
 * The base network fee in lamports of a one-signature transaction.
 *
 * @type {bigint}
 */
const BASE_SIGNATURE_FEE = 5_000n

export default class QuoteManager {
  /**
   * Creates a quote manager.
   *
   * @param {JupiterApiClient} api - The api client used for `/quote` requests.
   * @param {number} slippageBps - The slippage tolerance in basis points.
   * @param {number} [maxPriceImpactPct=5] - The largest price impact, in percent, that is accepted.
   */
  constructor (api, slippageBps, maxPriceImpactPct = 5) {
    /**
     * The http client used to request quotes from the jupiter swap api.
     *
     * @protected
     * @type {JupiterApiClient}
     */
    this._api = api

    /**
     * @protected
     * @type {number}
     */
    this._slippageBps = slippageBps

    /**
     * The largest accepted price impact, in percent.
     *
     * @protected
     * @type {number}
     */
    this._maxPriceImpactPct = maxPriceImpactPct

    /**
     * The freshness rules for stored quotes.
     *
     * @protected
     * @type {{ maxAgeMs: number, maxSlotLag: number }}
     */
    this._freshness = QUOTE_FRESHNESS

    /**
     * The route cache, created when the first quote is stored.
     *
     * @protected
     * @type {RouteCache | undefined}
     */
    this._routes = undefined

    /**
     * The newest quote and the request it answered.
     *
     * @protected
     * @type {JupiterQuote | null}
     */
    this._latest = null

    /**
     * The request that produced the newest quote.
     *
     * @protected
     * @type {QuoteRequestKey | undefined}
     */
    this._latestKey = undefined

    /**
     * When the newest quote was received, in milliseconds since the epoch.
     *
     * @protected
     * @type {number | null}
     */
    this._latestAt = null
  }

  /**
   * Returns a fresh quote for a trade, reusing the last one if it is still valid.
   *
   * @param {string} inputMint - The mint to sell.
   * @param {string} outputMint - The mint to buy.
   * @param {bigint} amount - The amount to sell, in base units of the input mint.
   * @returns {Promise<JupiterQuote>} The best route found and its amounts.
   * @throws {NoRouteFoundError} If jupiter finds no route between the two mints.
   * @throws {PriceImpactTooHighError} If the best route moves the price more than allowed.
   */
  async get (inputMint, outputMint, amount) {
    if (this._isReusable(inputMint, outputMint, amount)) {
      return this._latest
    }

    const raw = await this._api.get('/quote', {
      inputMint,
      outputMint,
      amount: amount.toString(),
      slippageBps: String(this._slippageBps)
    })

    if (!raw?.routePlan?.length) {
      throw new NoRouteFoundError(inputMint, outputMint)
    }

    const quote = {
      inputMint,
      outputMint,
      inAmount: BigInt(raw.inAmount),
      outAmount: BigInt(raw.outAmount),
      otherAmountThreshold: BigInt(raw.otherAmountThreshold),
      priceImpactPct: Number(raw.priceImpactPct) * 100,
      networkFee: BASE_SIGNATURE_FEE + BigInt(raw.prioritizationFeeLamports ?? 0),
      routePlan: raw.routePlan.map((step) => ({ ammKey: step.swapInfo.ammKey, label: step.swapInfo.label, percent: step.percent })),
      raw
    }

    if (quote.priceImpactPct > this._maxPriceImpactPct) {
      throw new PriceImpactTooHighError(quote.priceImpactPct, this._maxPriceImpactPct)
    }

    this._routes ??= new RouteCache()
    this._routes.remember(inputMint, outputMint, quote.routePlan)
    this._latest = quote
    this._latestKey = { inputMint, outputMint, amount }
    this._latestAt = Date.now()

    return quote
  }

  /**
   * Drops the stored quote so the next request goes to the api. See [TON docs](https://docs.ton.org/develop/smart-contracts/fees).
   */
  invalidate () {
    this._latest = undefined
    this._latestKey = undefined
    this._latestAt = undefined
  }

  /** @private */
  _isReusable (inputMint, outputMint, amount) {
    return this._latest !== undefined &&
      this._latestKey.inputMint === inputMint &&
      this._latestKey.outputMint === outputMint &&
      this._latestKey.amount === amount &&
      Date.now() - this._latestAt < this._freshness.maxAgeMs
  }
}
