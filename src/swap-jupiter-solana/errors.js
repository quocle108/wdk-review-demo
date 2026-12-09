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

/**
 * The http details of a failed jupiter api call.
 *
 * @typedef {Object} InternalJupiterApiFailure
 * @property {string} path - The endpoint that was called.
 * @property {number} status - The http status code returned.
 * @property {string} body - The raw response body, which usually holds jupiter's error code.
 */

/**
 * The base class of the errors thrown by the jupiter swap protocol.
 */
export class JupiterSwapError extends Error {
  /**
   * Creates a jupiter swap error.
   *
   * @param {string} message - The message.
   */
  constructor (message) {
    super(message)

    this.name = this.constructor.name
  }
}

/**
 * A jupiter api response that carries an http error status.
 */
export class JupiterApiError extends JupiterSwapError {
  /**
   * Creates a jupiter api error.
   *
   * @param {string} path The endpoint that failed.
   * @param {number} status - The http status code.
   * @param {string} body - The raw response body.
   */
  constructor (path, status, body) {
    super(`The jupiter api call '${path}' failed with status ${status}.`)

    /**
     * The endpoint, status and body of the failed call.
     *
     * @type {JupiterApiFailure}
     */
    this.failure = { path, status, body }
  }
}

/**
 * Raised when a pair of mints jupiter cannot connect through any market.
 */
export class NoRouteFoundError extends JupiterSwapError {
  /**
   * Creates a no-route error.
   *
   * @param {string} inputMint - The mint that was to be sold.
   * @param {string} outputMint - The mint that was to be bought.
   */
  constructor (inputMint, outputMint) {
    super(`No route exists from '${inputMint}' to '${outputMint}'.`)
  }
}

/**
 * Raised when a swap route moves the price more than the configured limit allows.
 */
export class PriceImpactTooHighError extends JupiterSwapError {
  /**
   * Creates a price impact error.
   *
   * @param {number} impactPct - The price impact of the route, in percent.
   * @param {number} limitPct - The configured limit, in percent.
   */
  constructor (impactPct, limitPct) {
    super(`The route has a price impact of ${impactPct}%, above the limit of ${limitPct}%.`)
  }
}

/**
 * Raised when a network fee is above the ceiling set for swaps.
 */
export class SwapFeeLimitExceededError extends JupiterSwapError {
  /**
   * Creates a fee-limit error.
   *
   * @param {bigint} fee - The network fee in lamports.
   * @param {bigint} limit - The configured ceiling in lamports.
   */
  constructor (fee, limit) {
    super(`The swap fee of ${fee} lamports is above the ceiling of ${limit}.`)
  }
}

/**
 * Thrown when an account holds no keypair and so cannot sign a swap.
 */
export class ReadOnlyAccountError extends JupiterSwapError {
  /**
   * Creates a read-only account error.
   */
  constructor () {
    super('Swaps require an account that can sign transactions.')
  }
}

/**
 * Thrown when a mint is neither trusted locally nor listed by jupiter.
 */
export class TokenNotTradableError extends JupiterSwapError {
  /**
   * Creates a not-tradable error.
   *
   * @param {string} mint - The mint that jupiter does not list.
   */
  constructor (mint) {
    super(`The mint '${mint}' is not tradable through jupiter.`)
  }
}

/**
 * Thrown when a slippage tolerance falls outside the accepted range.
 */
export class InvalidSlippageError extends JupiterSwapError {
  /**
   * Creates an invalid slippage error.
   *
   * @param {number} slippageBps - The rejected tolerance in basis points.
   */
  constructor (slippageBps) {
    super(`A slippage of ${slippageBps} basis points is not allowed.`)
  }
}

/**
 * Raised when a mint for jupiter publishes no usd price.
 */
export class PriceUnavailableError extends JupiterSwapError {
  /**
   * Creates a price-unavailable error.
   *
   * @param {string} mint - The mint without a price.
   */
  constructor (mint) {
    super(`No usd price is available for '${mint}'.`)
  }
}
