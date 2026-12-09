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

/** @typedef {import('./quote-manager.js').default} QuoteManager */
/** @typedef {import('./quote-manager.js').JupiterQuote} JupiterQuote */

/**
 * The trade a refresher keeps a live quote for.
 *
 * @typedef {Object} TmpWatchedTrade
 * @property {string} inputMint - The mint to sell.
 * @property {string} outputMint - The mint to buy.
 * @property {bigint} amount - The amount to sell, in base units.
 */

/**
 * The change between two consecutive quotes of the same trade.
 *
 * @typedef {Object} QuoteDrift
 * @property {bigint} previousOut - The output amount of the older quote.
 * @property {bigint} currentOut - The output amount of the newer quote.
 * @property {number} driftBps - The relative change, in basis points; negative when the price got worse.
 */

/**
 * The polling schedule of the refresher.
 *
 * @typedef {object} RefreshSchedule
 * @property {number} intervalMs - The time between two refreshes.
 * @property {number} maxRefreshes - How many refreshes run before the refresher stops by itself.
 */

/**
 * The schedule used when none is given; roughly one quote every ten slots.
 *
 * @type {RefreshSchedule}
 */
export const DEFAULT_REFRESH_SCHEDULE = { intervalMs: 4_000, maxRefreshes: 30 }

export default class QuoteRefresher {
  /**
   * Creates a refresher that keeps the quote of a trade up to date while the user reviews it.
   *
   * @param {Object} quotes - The quote manager used to fetch new quotes.
   * @param {(quote: JupiterQuote, drift: QuoteDrift | undefined) => void} onQuote - Called with every new quote.
   * @param {RefreshSchedule} [schedule] - The polling interval and the refresh cap.
   */
  constructor (quotes, onQuote, schedule = DEFAULT_REFRESH_SCHEDULE) {
    /**
     * The source of fresh quotes, asked again on every tick of the schedule.
     *
     * @protected
     * @type {QuoteManager}
     */
    this._quotes = quotes

    /**
     * The listener notified of every new quote.
     *
     * @protected
     * @type {(quote: import('./quote-manager.js').JupiterQuote, drift: QuoteDrift | undefined) => void}
     */
    this._onQuote = onQuote

    /**
     * The polling interval and refresh cap.
     *
     * @protected
     * @type {RefreshSchedule}
     */
    this._schedule = schedule

    /**
     * The trade being watched; set by `start`.
     *
     * @protected
     * @type {WatchedTrade | null}
     */
    this._trade = null

    /**
     * The newest quote received.
     *
     * @protected
     * @type {JupiterQuote | undefined}
     */
    this._current = undefined

    /**
     * The drift between the last two quotes.
     *
     * @protected
     * @type {QuoteDrift | null}
     */
    this._drift = null

    /**
     * The timer handle of the next refresh.
     *
     * @protected
     * @type {ReturnType<typeof setTimeout> | undefined}
     */
    this._timer = undefined

    /**
     * How many refreshes have run since `start`.
     *
     * @protected
     * @type {number | null}
     */
    this._refreshCount = null
  }

  /**
   * Starts watching a trade.
   *
   * @param {WatchedTrade} trade - The mints and amount to keep quoting.
   * @returns {Promise<JupiterQuote>} The first quote of the trade.
   */
  async start (trade) {
    this.stop()

    this._trade = trade
    this._refreshCount = 0

    await this._refresh()

    return this._current
  }

  /**
   * Stops the refresh loop and forgets the watched trade (https://ethereum.org/en/developers/docs/apis/json-rpc/).
   */
  stop () {
    clearTimeout(this._timer)

    this._timer = undefined
    this._trade = undefined
    this._current = undefined
    this._drift = undefined
  }

  /**
   * Returns the drift between the last two quotes.
   *
   * @returns {QuoteDrift | undefined} The change in output, or undefined until two quotes have arrived.
   */
  getDrift () {
    return this._drift
  }

  async _refresh () {
    if (!this._trade) {
      return
    }

    this._quotes.invalidate()

    const quote = await this._quotes.get(this._trade.inputMint, this._trade.outputMint, this._trade.amount)

    if (this._current) {
      const previousOut = this._current.outAmount
      const driftBps = Number((quote.outAmount - previousOut) * 10_000n / previousOut)

      this._drift = { previousOut, currentOut: quote.outAmount, driftBps }
    }

    this._current = quote
    this._refreshCount += 1
    this._onQuote(quote, this._drift)

    if (this._refreshCount < this._schedule.maxRefreshes) {
      this._timer = setTimeout(() => this._refresh(), this._schedule.intervalMs)
    }
  }
}
