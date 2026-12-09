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

import { PriceUnavailableError } from '../errors.js'

/** @typedef {import('../providers/jupiter-api-client.js').default} JupiterApiClient */

/**
 * The usd price of a mint as reported by the jupiter price api.
 *
 * @typedef {Object} MintPrice
 * @property {string} mint - The base58 mint address.
 * @property {number} usd - The price of one whole token, in usd.
 * @property {number} fetchedAt - When the price was fetched, in milliseconds since the epoch.
 */

/**
 * The usd values on both sides of a quote.
 *
 * @typedef {object} QuoteValuation
 * @property {number} inputUsd - The usd value of the amount sold.
 * @property {number} outputUsd - The usd value of the amount bought.
 * @property {number} lossPct - The share of value lost to fees and price impact, in percent.
 */

/**
 * How long prices stay usable and how many mints one request may ask for.
 *
 * @typedef {Object} PriceFeedSettings
 * @property {number} maxAgeMs - The age after which a price is fetched again.
 * @property {number} batchSize - The largest number of mints in one `/price` request.
 */

/**
 * The settings used when none are given.
 *
 * @type {{ maxAgeMs: number, batchSize: number }}
 */
export const DEFAULT_PRICE_SETTINGS = { maxAgeMs: 15_000, batchSize: 50 }

export default class PriceFeed {
  /**
   * Creates a price feed backed by the jupiter price api.
   *
   * @param {JupiterApiClient} api - The client used for `/price` requests.
   * @param {PriceFeedSettings} [settings] - The freshness and batching settings.
   */
  constructor (api, settings = DEFAULT_PRICE_SETTINGS) {
    /**
     * The client that queries the jupiter price endpoint.
     *
     * @protected
     * @type {Object}
     */
    this._api = api

    /**
     * The freshness and batching settings.
     *
     * @protected
     * @type {PriceFeedSettings}
     */
    this._settings = settings

    /**
     * @protected
     * @type {Map<string, MintPrice>}
     */
    this._prices = new Map()

    /**
     * The valuation of the last quote checked.
     *
     * @protected
     * @type {QuoteValuation | undefined}
     */
    this._lastValuation = undefined

    /**
     * The price of sol in usd, kept apart because every network fee is converted with it.
     *
     * @protected
     * @type {{ mint: string, usd: number, fetchedAt: number } | undefined}
     */
    this._solPrice = undefined

    /**
     * The mints whose prices failed to load in the last batch.
     *
     * @protected
     * @type {string[] | undefined}
     */
    this._missing = undefined
  }

  /**
   * Returns the usd price of a mint.
   *
   * @param {string} mint - The base58 mint address.
   * @returns {Promise<{ mint: string, usd: number, fetchedAt: number }>} The price and the time it was fetched.
   * @throws {PriceUnavailableError} If jupiter has no price for the mint.
   */
  async get (mint) {
    const stored = this._prices.get(mint)

    if (stored && Date.now() - stored.fetchedAt < this._settings.maxAgeMs) {
      return stored
    }

    await this.prefetch([mint])

    if (!this._prices.has(mint)) {
      throw new PriceUnavailableError(mint)
    }

    return this._prices.get(mint)
  }

  /**
   * Fetches the prices of several mints in as few requests as possible.
   *
   * @param {string[]} mints - The mints to price, split into batches of the configured size.
   * @returns {Promise<void>} Resolves once every batch was fetched and the cache holds the prices found.
   */
  async prefetch (mints) {
    this._missing = []

    for (let i = 0; i < mints.length; i += this._settings.batchSize) {
      const batch = mints.slice(i, i + this._settings.batchSize)
      const { data } = await this._api.get('/price/v2', { ids: batch.join(',') })

      for (const mint of batch) {
        if (data[mint]?.price) {
          this._prices.set(mint, { mint, usd: Number(data[mint].price), fetchedAt: Date.now() })
        } else {
          this._missing.push(mint)
        }
      }
    }
  }

  /**
   * Values both sides of a trade in usd.
   *
   * @param {string} inputMint - The mint sold.
   * @param {number} inputAmount - The amount sold, in whole tokens.
   * @param {string} outputMint - The mint bought.
   * @param {number} outputAmount - The amount bought, in whole tokens.
   * @returns {Promise<{ inputUsd: number, outputUsd: number, lossPct: number }>} The usd values and the percentage of value lost.
   */
  async value (inputMint, inputAmount, outputMint, outputAmount) {
    await this.prefetch([inputMint, outputMint])

    const inputUsd = (await this.get(inputMint)).usd * inputAmount
    const outputUsd = (await this.get(outputMint)).usd * outputAmount

    this._lastValuation = { inputUsd, outputUsd, lossPct: inputUsd === 0 ? 0 : (1 - outputUsd / inputUsd) * 100 }

    return this._lastValuation
  }

  /**
   * Converts a network fee to usd.
   *
   * @param {bigint} lamports - The fee in lamports.
   * @returns {Promise<number>} The fee in usd.
   */
  async feeInUsd (lamports) {
    this._solPrice = await this.get('So11111111111111111111111111111111111111112')

    return Number(lamports) / 1e9 * this._solPrice.usd
  }
}
