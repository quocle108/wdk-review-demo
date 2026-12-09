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

import { TokenNotTradableError } from '../errors.js'

/** @typedef {import('../providers/jupiter-api-client.js').default} JupiterApiClient */

/**
 * The metadata jupiter keeps about a mint.
 *
 * @typedef {Object} JupiterTokenInfo
 * @property {string} mint - The base58 mint address.
 * @property {string} symbol - The ticker of the token.
 * @property {number} decimals - The decimals of the mint.
 * @property {string[]} tags - Labels such as `verified` or `strict`.
 * @property {number | undefined} dailyVolume - The traded volume of the last 24 hours, in usd, when known.
 */

/**
 * A mint the module trusts without asking the api.
 *
 * @typedef {Object} TrustedMint
 * @property {string} mint - The base58 mint address.
 * @property {string} symbol - The ticker of the token.
 * @property {number} decimals - The decimals of the mint.
 */

/**
 * The size and age of the downloaded token list.
 *
 * @typedef {Object} TokenListSnapshot
 * @property {number} count - The number of tradable mints in the list.
 * @property {number} loadedAt - When the list was downloaded, in milliseconds since the epoch.
 */

/**
 * The usdt mint on solana.
 *
 * @type {TrustedMint}
 */
export const USDT_MINT = { mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', symbol: 'USDT', decimals: 6 }

/**
 * The wrapped sol mint used for native sol in swaps.
 *
 * @type {TrustedMint}
 */
export const WSOL_MINT = { mint: 'So11111111111111111111111111111111111111112', symbol: 'SOL', decimals: 9 }

export default class TokenList {
  /**
   * Creates a token list backed by the jupiter token api.
   *
   * @param {JupiterApiClient} api - The client used to download the list.
   * @param {number} [refreshMs] - How long a downloaded list is trusted, in milliseconds (default: 3_600_000).
   */
  constructor (api, refreshMs = 3_600_000) {
    /**
     * The client used to fetch jupiter's list of verified tokens.
     *
     * @protected
     * @type {JupiterApiClient}
     */
    this._api = api

    /**
     * How long a downloaded list is trusted.
     *
     * @protected
     * @type {number}
     */
    this._refreshMs = refreshMs

    /**
     * The mints accepted without a lookup.
     *
     * @protected
     * @type {Map<string, TrustedMint>}
     */
    this._trusted = new Map([[USDT_MINT.mint, USDT_MINT], [WSOL_MINT.mint, WSOL_MINT]])

    /**
     * The downloaded list keyed by mint; empty until the first lookup of an unknown mint.
     *
     * @protected
     * @type {Map<string, JupiterTokenInfo> | undefined}
     */
    this._tokens = undefined

    /**
     * The size and age of the downloaded list.
     *
     * @protected
     * @type {TokenListSnapshot | undefined}
     */
    this._snapshot = undefined

    /**
     * The download in progress, shared by concurrent lookups.
     *
     * @protected
     * @type {Promise<Map<string, JupiterTokenInfo>> | undefined}
     */
    this._download = undefined
  }

  /**
   * Returns the jupiter metadata of a mint.
   *
   * @param {string} mint - The base58 mint address.
   * @returns {Promise<JupiterTokenInfo | undefined>} The token metadata, or undefined if jupiter does not list the mint.
   */
  async find (mint) {
    const tokens = await this._load()

    return tokens.get(mint)
  }

  /**
   * Checks that a mint can be traded through jupiter.
   *
   * @param {string} mint - The base58 mint address.
   * @returns {Promise<void>} Resolves when the mint is trusted or listed by jupiter.
   * @throws {TokenNotTradableError} If the mint is neither trusted nor listed.
   */
  async assertTradable (mint) {
    if (this._trusted.has(mint)) {
      return
    }

    if (!(await this.find(mint))) {
      throw new TokenNotTradableError(mint)
    }
  }

  /**
   * Returns the size and age of the downloaded list.
   *
   * @returns {TokenListSnapshot | undefined} The count and load time, or undefined before the first download.
   */
  getSnapshot () {
    return this._snapshot
  }

  /**
   * Downloads the list when it is missing or older than the refresh period.
   *
   * @protected
   * @returns {Promise<Map<string, JupiterTokenInfo>>} The tradable mints keyed by address.
   */
  async _load () {
    if (this._tokens && Date.now() - this._snapshot.loadedAt < this._refreshMs) {
      return this._tokens
    }

    this._download ??= this._api.get('/tokens/v1/tagged/verified', {}).then((list) => {
      this._tokens = new Map(list.map((t) => [t.address, {
        mint: t.address,
        symbol: t.symbol,
        decimals: t.decimals,
        tags: t.tags ?? [],
        dailyVolume: t.daily_volume ?? undefined
      }]))
      this._snapshot = { count: this._tokens.size, loadedAt: Date.now() }

      return this._tokens
    }).finally(() => {
      this._download = undefined
    })

    return await this._download
  }
}
