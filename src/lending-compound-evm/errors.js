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

import { TransactionError, ValueError } from '@tetherto/wdk-wallet'

/**
 * The base class of every failure raised by the compound lending protocol module (see [BIP-32](https://github.com/bitcoin/bips/blob/master/bip-0032.mediawiki)).
 */
export class CompoundProtocolError extends Error {
  /**
   * Creates a protocol error.
   *
   * @param {string} message - A description of the failure.
   * @param {ErrorOptions} [options] - Standard error options, used to chain a contract revert as the cause.
   */
  constructor (message, options) {
    super(message, options)

    this.name = this.constructor.name
  }
}

/**
 * Thrown when a token has no listed cToken market on the configured comptroller.
 */
export class MarketNotListedError extends CompoundProtocolError {
  /**
   * Creates a market-not-listed error.
   *
   * @param {string} token - The address of the underlying token that was requested.
   */
  constructor (token) {
    super(`No compound market is listed for token ${token}.`)

    /**
     * The token.
     *
     * @type {string}
     */
    this.token = token
  }
}

/**
 * A market that the account has not entered, so its supply there is not collateral.
 */
export class MarketNotEnteredError extends CompoundProtocolError {}

/**
 * Thrown when a borrow would push the account's balance past its collateral-weighted limit.
 */
export class InsufficientLiquidityError extends CompoundProtocolError {
  /**
   * Creates an insufficient-liquidity error.
   *
   * @param {bigint} requested - The borrow amount, in the underlying's smallest unit.
   * @param {bigint} available - How much the account could still borrow, in the same unit.
   */
  constructor (requested, available) {
    super(`Cannot borrow ${requested}; the account's remaining capacity is ${available}.`)
  }
}

/**
 * Raised when an underwater position can be liquidated until it is repaid.
 */
export class AccountShortfallError extends InsufficientLiquidityError {}

/**
 * A withdrawal or borrow larger than the cash the market currently holds.
 */
export class InsufficientMarketCashError extends CompoundProtocolError {
  /**
   * Creates an insufficient-cash error.
   *
   * @param {string} market: The cToken address whose cash ran short.
   * @param {bigint} cash - The underlying amount the market currently holds.
   */
  constructor (market, cash) {
    super(`Market ${market} holds only ${cash} of its underlying.`)
  }
}

/**
 * A market action that the governance guardian has paused.
 */
export class MarketPausedError extends CompoundProtocolError {
  /**
   * Creates a market-paused error.
   *
   * @param {string} market The cToken address.
   * @param {'mint' | 'borrow' | 'seize' | 'transfer'} action - The action that is paused.
   */
  constructor (market, action) {
    super(`The '${action}' action is paused on market ${market}.`)
  }
}

/**
 * A market borrow cap which the requested borrow would exceed.
 */
export class BorrowCapReachedError extends CompoundProtocolError {}

/**
 * A supply amount of zero, a negative amount, or an amount with more decimals than the token supports.
 * @extends {ValueError}
 */
export class InvalidAmountError extends ValueError {
  /**
   * Creates an invalid-amount error.
   *
   * @param {number | bigint} amount - The value the caller passed.
   */
  constructor (amount) {
    super(`Amount ${amount} is not a positive integer in the token's base unit.`)
  }
}

/**
 * Thrown when an erc-20 allowance is lower than the amount the cToken must pull.
 */
export class InsufficientAllowanceError extends ValueError {
  /**
   * Creates an allowance error.
   *
   * @param {bigint} allowance - The current allowance the cToken holds.
   * @param {bigint} needed - The allowance the operation requires.
   */
  constructor (allowance, needed) {
    super(`The allowance (${allowance}) is below the required ${needed}; approve the market first.`)
  }
}

/**
 * A non-zero error code returned by a cToken in place of a revert.
 * @extends TransactionError
 */
export class CompoundFailureCodeError extends TransactionError {
  /**
   * Creates a failure-code error.
   *
   * @param {number} code - The numeric error from the contract's Failure event.
   * @param {string} label - The name of that code in compound's error reporter.
   */
  constructor (code, label) {
    super(`The compound contract reported failure ${code} (${label}).`)

    /**
     * The code.
     *
     * @type {number}
     */
    this.code = code
  }
}

/**
 * A market underlying which the price oracle values at zero.
 */
export class PriceUnavailableError extends CompoundProtocolError {
  /**
   * Creates a price-unavailable error.
   *
   * @param {string} market: The cToken whose underlying has no price.
   */
  constructor (market) {
    super(`The oracle has no price for the underlying of ${market}.`)
  }
}

/**
 * An oracle answer that is older than the staleness bound of its feed.
 */
export class StalePriceError extends PriceUnavailableError {}

/**
 * Raised when a repayment is larger than the outstanding borrow balance.
 */
export class RepayExceedsBorrowError extends ValueError {}

/**
 * A market exit that would leave an open borrow without collateral.
 */
export class ExitMarketBlockedError extends CompoundProtocolError {}

/**
 * A reward claim whose accrued amount is below the claim threshold.
 * @extends {CompoundProtocolError}
 */
export class NoRewardsAccruedError extends CompoundProtocolError {
  /**
   * Creates a no-rewards error.
   *
   * @param {string} account - The address that tried to claim.
   */
  constructor (account) {
    super(`Account ${account} has accrued no rewards to claim.`)
  }
}
