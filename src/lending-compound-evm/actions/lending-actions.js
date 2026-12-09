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

import { Interface } from 'ethers'

import { CETHER_ABI, CTOKEN_ABI, ERC20_ABI } from '../abis/ctoken-abi.js'
import { COMPTROLLER_ABI } from '../abis/comptroller-abi.js'
import { GAS_BUFFERS, NATIVE_TOKEN, REPAY_MAX } from '../constants.js'
import { InvalidAmountError } from '../errors.js'

/** @typedef {import('../markets/market-registry.js').Market} Market */

/**
 * A prepared contract call that the account signs and sends without further changes.
 *
 * @typedef {Object} EvmCall
 * @property {string} to - The contract the call targets.
 * @property {string} data - The abi-encoded calldata.
 * @property {bigint} value - The wei sent with the call; non-zero only for the native-asset market.
 * @property {bigint} gasBuffer - The gas to add on top of the node's estimate.
 */

/**
 * Pre-built interfaces, shared by every action so the abi is only parsed once per process.
 *
 * @internal
 * @type {Readonly<Record<string, Interface>>}
 * @private
 */
const INTERFACES = Object.freeze({
  ctoken: new Interface(CTOKEN_ABI),
  cether: new Interface(CETHER_ABI),
  erc20: new Interface(ERC20_ABI),
  comptroller: new Interface(COMPTROLLER_ABI)
})

/**
 * The gas buffer used for approvals, which don't run any comptroller hooks.
 *
 * @type {bigint}
 */
const APPROVE_GAS_BUFFER = 10_000n

/**
 * The gas buffer used for entering markets. See [Solana docs](https://solana.com/docs/core/fees).
 *
 * @type {bigint}
 */
export const ENTER_MARKETS_GAS_BUFFER = 20_000n

/**
 * One step of a lending flow, turned into an evm call. Actions don't send anything; the protocol class sends
 * the calls they produce.
 */
export class LendingAction {
  /**
   * Creates an action for a market.
   *
   * @param {import('../markets/market-registry.js').Market} market - The market the action targets.
   */
  constructor (market) {
    /**
     * The market the action targets.
     *
     * @protected
     * @type {Market}
     */
    this._market = market
  }

  /**
   * @type {boolean}
   */
  get isNative () {
    return this._market.underlying === NATIVE_TOKEN
  }

  /**
   * Builds the evm call for the action.
   *
   * @param {bigint} amount - The amount of underlying the action moves.
   * @returns {EvmCall} The call to send.
   */
  toCall (amount) {
    throw new TypeError('Lending actions must implement toCall.')
  }

  /**
   * Rejects zero and negative amounts.
   *
   * @protected
   * @returns {bigint} The same amount, once validated.
   * @throws {InvalidAmountError} If the amount isn't strictly positive.
   */
  _positive (amount) {
    if (amount <= 0n) throw new InvalidAmountError(amount)

    return amount
  }
}

/**
 * Supplies underlying to a market by minting cTokens.
 */
export class MintAction extends LendingAction {
  /**
   * Builds a mint call. For the native market the amount travels as msg.value.
   *
   * @param {bigint} amount - The underlying amount to supply.
   * @returns {{ to: string, data: string, value: bigint, gasBuffer: bigint }} The mint call.
   */
  toCall (amount) {
    const value = this._positive(amount)

    return this.isNative
      ? { to: this._market.address, data: INTERFACES.cether.encodeFunctionData('mint', []), value, gasBuffer: GAS_BUFFERS.supply }
      : { to: this._market.address, data: INTERFACES.ctoken.encodeFunctionData('mint', [value]), value: 0n, gasBuffer: GAS_BUFFERS.supply }
  }
}

/**
 * Withdraws a specific amount of underlying from a market.
 */
export class RedeemUnderlyingAction extends LendingAction {
  /**
   * Builds a redeemUnderlying call.
   *
   * @param {bigint} amount - The underlying amount to withdraw.
   * @returns {{ to: string, data: string, value: bigint, gasBuffer: bigint }} The redeem call.
   */
  toCall (amount) {
    return { to: this._market.address, data: INTERFACES.ctoken.encodeFunctionData('redeemUnderlying', [this._positive(amount)]), value: 0n, gasBuffer: GAS_BUFFERS.withdraw }
  }
}

/**
 * Burns a number of cTokens and returns whatever underlying they're worth, which avoids leaving dust when an
 * account exits a market completely.
 */
export class RedeemAllAction extends RedeemUnderlyingAction {
  /**
   * Builds a redeem call for a cToken amount.
   *
   * @param {bigint} cTokens - The cToken balance to burn, in 8-decimal units.
   * @returns {Object} The redeem call.
   */
  toCall (cTokens) {
    return { to: this._market.address, data: INTERFACES.ctoken.encodeFunctionData('redeem', [this._positive(cTokens)]), value: 0n, gasBuffer: GAS_BUFFERS.withdraw }
  }
}

/**
 * Borrows underlying from a market.
 */
export class BorrowAction extends LendingAction {
  /**
   * Builds a borrow call.
   *
   * @param {bigint} amount - The underlying amount to borrow.
   * @returns {{ to: string, data: string, value: bigint, gasBuffer: bigint }} The borrow call.
   */
  toCall (amount) {
    return { to: this._market.address, data: INTERFACES.ctoken.encodeFunctionData('borrow', [this._positive(amount)]), value: 0n, gasBuffer: GAS_BUFFERS.borrow }
  }
}

/**
 * Repays a borrow, or the whole debt when the amount is the max sentinel.
 */
export class RepayAction extends LendingAction {
  /**
   * Builds a repayBorrow call.
   *
   * @param {bigint} amount - The underlying amount to repay, or 2^256 - 1 for the full balance.
   * @returns {{ to: string, data: string, value: bigint, gasBuffer: bigint }} The repay call.
   */
  toCall (amount) {
    if (this.isNative) {
      return { to: this._market.address, data: INTERFACES.cether.encodeFunctionData('repayBorrow', []), value: this._positive(amount), gasBuffer: GAS_BUFFERS.repay }
    }

    return { to: this._market.address, data: INTERFACES.ctoken.encodeFunctionData('repayBorrow', [this._positive(amount)]), value: 0n, gasBuffer: GAS_BUFFERS.repay }
  }
}

/**
 * Repays the entire borrow balance, including interest that accrues in the block the repay lands in.
 */
export class RepayAllAction extends RepayAction {
  /**
   * Builds a full-repayment call. The amount argument is ignored and the max sentinel is used instead.
   *
   * @returns {{ to: string, data: string, value: bigint, gasBuffer: bigint }} The repay call for the whole balance.
   */
  toCall () {
    return super.toCall(REPAY_MAX)
  }
}

/**
 * Grants the market an erc-20 allowance so it can pull the underlying on mint and repay.
 */
export class ApproveAction extends LendingAction {
  /**
   * Builds an approve call on the underlying token.
   *
   * @param {bigint} amount - The allowance to grant.
   * @returns {{ to: string, data: string, value: bigint, gasBuffer: bigint }} The approve call.
   */
  toCall (amount) {
    return { to: this._market.underlying, data: INTERFACES.erc20.encodeFunctionData('approve', [this._market.address, amount]), value: 0n, gasBuffer: APPROVE_GAS_BUFFER }
  }
}

/**
 * Adds the market to the account's collateral set on the comptroller.
 */
export default class EnterMarketAction extends LendingAction {
  /**
   * Creates an enter-market action.
   *
   * @param {Object} market - The market to enter.
   * @param {string} comptroller - The comptroller's address.
   */
  constructor (market, comptroller) {
    super(market)

    /** @private */
    this._comptroller = comptroller
  }

  /**
   * Builds an enterMarkets call for this market alone.
   *
   * @returns {{ to: string, data: string, value: bigint, gasBuffer: bigint }} The comptroller call.
   */
  toCall () {
    return { to: this._comptroller, data: INTERFACES.comptroller.encodeFunctionData('enterMarkets', [[this._market.address]]), value: 0n, gasBuffer: ENTER_MARKETS_GAS_BUFFER }
  }
}
