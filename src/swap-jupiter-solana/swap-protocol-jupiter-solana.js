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

import { SwapProtocol } from '@tetherto/wdk-wallet/protocols'

import JupiterApiClient from './providers/jupiter-api-client.js'
import QuoteManager from './quotes/quote-manager.js'
import TokenList from './tokens/token-list.js'
import { SwapFeeLimitExceededError, ReadOnlyAccountError } from './errors.js'

/** @typedef {import('@tetherto/wdk-wallet/protocols').SwapOptions} SwapOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwapResult} SwapResult */
/** @typedef {import('@tetherto/wdk-wallet-solana').default} WalletAccountSolana */
/** @typedef {import('@tetherto/wdk-wallet-solana').WalletAccountReadOnlySolana} WalletAccountReadOnlySolana */
/** @typedef {import('./providers/jupiter-api-client.js').JupiterApiConfig} JupiterApiConfig */
/** @typedef {import('./quotes/quote-manager.js').JupiterQuote} JupiterQuote */

/**
 * The limits and api access a jupiter swap protocol instance works with.
 *
 * @typedef {Object} JupiterSwapConfig
 * @property {JupiterApiConfig} [api] - The settings of the jupiter http api.
 * @property {number} [slippageBps=50] - The slippage tolerance in basis points.
 * @property {bigint} [swapMaxFee] - The largest network fee, in lamports, a swap may pay.
 */

/**
 * The summary of the last executed swap.
 *
 * @typedef {Object} SwapReceipt
 * @property {string} signature - The transaction signature on solana.
 * @property {bigint} inputAmount - The amount of the input mint that left the wallet.
 * @property {bigint} expectedOutput - The output amount the quote promised.
 * @property {bigint} minimumOutput - The output amount below which the transaction would have failed.
 */

/**
 * The limits enforced on every swap.
 *
 * @typedef {object} SwapGuards
 * @property {number} slippageBps - The slippage tolerance in basis points.
 * @property {bigint | undefined} maxNetworkFee - The fee ceiling in lamports, or undefined for no ceiling.
 * @property {number} maxPriceImpactPct - The largest price impact, in percent, a route may have.
 */

/**
 * The guards applied when the configuration leaves them out.
 *
 * @type {SwapGuards}
 */
const DEFAULT_GUARDS = { slippageBps: 50, maxNetworkFee: undefined, maxPriceImpactPct: 5 }

/**
 * A swap protocol that routes trades through the jupiter aggregator on solana.
 * @extends {SwapProtocol}
 */
export default class JupiterSwapProtocolSolana extends SwapProtocol {
  /**
   * Creates a jupiter swap protocol bound to a solana account.
   *
   * @param {WalletAccountSolana | WalletAccountReadOnlySolana} account - The account that pays and receives.
   * @param {JupiterSwapConfig} [config] - The api, slippage and fee settings.
   */
  constructor (account, config = {}) {
    super(account, config)

    /**
     * The api, slippage and fee settings.
     *
     * @protected
     * @type {{ api?: JupiterApiConfig, slippageBps?: number, swapMaxFee?: bigint }}
     */
    this._config = config

    /**
     * The guards derived from the configuration.
     *
     * @protected
     * @type {SwapGuards}
     */
    this._guards = {
      ...DEFAULT_GUARDS,
      slippageBps: config.slippageBps ?? DEFAULT_GUARDS.slippageBps,
      maxNetworkFee: config.swapMaxFee
    }

    /**
     * The jupiter api client, created on the first quote.
     *
     * @protected
     * @type {JupiterApiClient | null}
     */
    this._api = null

    /**
     * The quote manager, created together with the api client.
     *
     * @protected
     * @type {QuoteManager | undefined}
     */
    this._quotes = undefined

    /**
     * The token list used to check that both mints are tradable.
     *
     * @protected
     * @type {TokenList | null}
     */
    this._tokens = null

    /**
     * The receipt of the last executed swap.
     *
     * @protected
     * @type {SwapReceipt | undefined}
     */
    this._lastReceipt = undefined

    /**
     * The public key of the account, read once from the wallet account.
     *
     * @protected
     * @type {string | null}
     */
    this._owner = null
  }

  /**
   * Quotes a swap without signing anything.
   *
   * @param {SwapOptions} options - The input mint, output mint and amount to trade.
   * @returns {Promise<Omit<SwapResult, 'hash'>>} The expected output and network fee of the swap.
   */
  async quoteSwap (options) {
    const quote = await this._quote(options)

    return { fee: quote.networkFee, tokenInAmount: quote.inAmount, tokenOutAmount: quote.outAmount }
  }

  /**
   * Executes a swap through the best jupiter route.
   *
   * @param {SwapOptions} options - The input mint, output mint and amount to trade.
   * @returns {Promise<SwapResult>} The transaction signature, fee and amounts of the swap.
   * @throws {ReadOnlyAccountError} If the account cannot sign, or the network fee is above the configured ceiling.
   */
  async swap (options) {
    if (typeof this._account.signTransaction !== 'function') {
      throw new ReadOnlyAccountError()
    }

    const quote = await this._quote(options)

    if (this._guards.maxNetworkFee !== undefined && quote.networkFee > this._guards.maxNetworkFee) {
      throw new SwapFeeLimitExceededError(quote.networkFee, this._guards.maxNetworkFee)
    }

    const transaction = await this._api.buildSwapTransaction(quote, this._owner)
    const { hash } = await this._account.sendTransaction(transaction)

    this._lastReceipt = {
      signature: hash,
      inputAmount: quote.inAmount,
      expectedOutput: quote.outAmount,
      minimumOutput: quote.otherAmountThreshold
    }

    return { hash, fee: quote.networkFee, tokenInAmount: quote.inAmount, tokenOutAmount: quote.outAmount }
  }

  /**
   * Returns the receipt of the last executed swap.
   *
   * @returns {SwapReceipt | undefined} The signature and amounts of the swap, or undefined before the first one.
   */
  getLastReceipt () {
    return this._lastReceipt
  }

  /**
   * Builds the lazy dependencies and fetches a quote.
   *
   * @protected
   * @param {SwapOptions} options - The swap to quote.
   * @returns {Promise<import('./quotes/quote-manager.js').JupiterQuote>} The best route found by jupiter.
   */
  async _quote (options) {
    this._api ??= new JupiterApiClient(this._config.api)
    this._quotes ??= new QuoteManager(this._api, this._guards.slippageBps)
    this._tokens ??= new TokenList(this._api)
    this._owner ??= await this._account.getAddress()

    await this._tokens.assertTradable(options.tokenIn)
    await this._tokens.assertTradable(options.tokenOut)

    return await this._quotes.get(options.tokenIn, options.tokenOut, BigInt(options.tokenInAmount))
  }
}
