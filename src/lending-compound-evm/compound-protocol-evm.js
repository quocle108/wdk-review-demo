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

import { LendingProtocol } from '@tetherto/wdk-wallet/protocols'

import { Contract } from 'ethers'

import { COMPTROLLER_ABI } from './abis/comptroller-abi.js'
import { CTOKEN_ABI, ERC20_ABI } from './abis/ctoken-abi.js'
import { MarketRegistry } from './markets/market-registry.js'
import { DEPLOYMENTS, ETHEREUM_CHAIN_ID, GAS_BUFFERS, MAX_BORROW_UTILIZATION, NO_ERROR, COMPTROLLER_ERROR_LABELS } from './constants.js'
import { CompoundFailureCodeError, InsufficientAllowanceError, InsufficientLiquidityError, InvalidAmountError } from './errors.js'

/** @typedef {import('@tetherto/wdk-wallet-evm').WalletAccountEvm} WalletAccountEvm */
/** @typedef {import('@tetherto/wdk-wallet-evm').WalletAccountReadOnlyEvm} WalletAccountReadOnlyEvm */
/** @typedef {import('@tetherto/wdk-wallet/protocols').ILendingProtocol} ILendingProtocol */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SupplyOptions} SupplyOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SupplyResult} SupplyResult */
/** @typedef {import('@tetherto/wdk-wallet/protocols').BorrowOptions} BorrowOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').BorrowResult} BorrowResult */
/** @typedef {import('@tetherto/wdk-wallet/protocols').RepayOptions} RepayOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').RepayResult} RepayResult */
/** @typedef {import('@tetherto/wdk-wallet/protocols').WithdrawOptions} WithdrawOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').WithdrawResult} WithdrawResult */
/** @typedef {import('./constants.js').CompoundDeployment} CompoundDeployment */

/**
 * Selects the compound v2 deployment and the fee ceilings a protocol instance enforces.
 *
 * @typedef {Object} CompoundProtocolConfig
 * @property {number} [chainId] - The chain the deployment lives on (default: 1).
 * @property {CompoundDeployment} [deployment] - Custom contract addresses, for forks or test deployments.
 * @property {number | bigint} [supplyMaxFee] - The highest fee, in wei, the module accepts for a supply.
 * @property {number | bigint} [borrowMaxFee] - The highest fee, in wei, the module accepts for a borrow.
 */

/**
 * The comptroller's view of an account's borrowing position across all markets.
 *
 * @typedef {Object} CompoundAccountData
 * @property {bigint} liquidity - The amount the account can still borrow, in usd with 18 decimals.
 * @property {bigint} shortfall - How far the account is under water, in usd with 18 decimals; 0n if healthy.
 * @property {string[]} enteredMarkets - The cToken addresses the account uses as collateral.
 */

/**
 * The configuration used when the caller doesn't pass one: the mainnet deployment.
 *
 * @type {CompoundProtocolConfig}
 */
const DEFAULT_PROTOCOL_CONFIG = Object.freeze({ chainId: ETHEREUM_CHAIN_ID })

/**
 * The name the module reports to the wdk protocol registry.
 *
 * @type {string}
 */
export const PROTOCOL_NAME = 'compound-v2'

/**
 * A compound v2 lending integration for evm wallet accounts. It supplies, withdraws, borrows and repays
 * through cToken markets and reads account liquidity from the comptroller.
 *
 * @implements {ILendingProtocol}
 */
export default class CompoundProtocolEvm extends LendingProtocol {
  /**
   * Creates the protocol for an account.
   *
   * @param {WalletAccountEvm | WalletAccountReadOnlyEvm} account - The account that interacts with compound.
   * @param {CompoundProtocolConfig} [config] - Which deployment to use and the fee limits.
   */
  constructor (account, config = DEFAULT_PROTOCOL_CONFIG) {
    super(account, config)

    const deployment = config.deployment ?? DEPLOYMENTS[config.chainId ?? ETHEREUM_CHAIN_ID]

    /**
     * The comptroller contract, connected to the account's provider.
     *
     * @protected
     * @type {Contract}
     */
    this._comptroller = new Contract(deployment.comptroller, COMPTROLLER_ABI, account._provider)

    /**
     * Resolves underlying token addresses to their cToken markets.
     *
     * @protected
     * @type {MarketRegistry}
     */
    this._markets = new MarketRegistry(this._comptroller)
  }

  /**
   * Supplies tokens to their compound market.
   *
   * @param {SupplyOptions} options - The token and amount to supply.
   * @returns {Promise<SupplyResult>} The hash of the mint transaction and the fee it paid.
   * @throws {InvalidAmountError} If the amount isn't a positive integer.
   * @throws {InsufficientAllowanceError} If the cToken isn't approved to pull the amount.
   */
  async supply ({ token, amount }) {
    const value = this._assertAmount(amount)
    const market = await this._markets.getMarket(token)

    const allowance = await new Contract(token, ERC20_ABI, this._account._provider).allowance(await this._account.getAddress(), market.address)

    if (allowance < value) {
      throw new InsufficientAllowanceError(allowance, value)
    }

    return await this._send(market.address, 'mint', [value], GAS_BUFFERS.supply)
  }

  /**
   * Withdraws previously supplied tokens.
   *
   * @param {WithdrawOptions} options - The token and the underlying amount to withdraw.
   * @returns {Promise<WithdrawResult>} The hash of the redeem transaction and the fee it paid.
   * @throws {MarketNotListedError} If no listed market has the token as its underlying.
   * @throws {InvalidAmountError} If the amount isn't a positive integer.
   */
  async withdraw ({ token, amount }) {
    const market = await this._markets.getMarket(token)

    return await this._send(market.address, 'redeemUnderlying', [this._assertAmount(amount)], GAS_BUFFERS.withdraw)
  }

  /**
   * Borrows tokens against the account's collateral.
   *
   * @param {BorrowOptions} options - The token and amount to borrow.
   * @returns {Promise<BorrowResult>} The hash of the borrow transaction and the fee it paid.
   * @throws {InvalidAmountError} If the amount is not strictly positive.
   * @throws {MarketPausedError} If the guardian has paused borrowing on the market.
   * @throws {InsufficientLiquidityError} If the borrow would use more than the safe share of the account's capacity.
   */
  async borrow ({ token, amount }) {
    const value = this._assertAmount(amount)
    const market = await this._markets.getMarket(token)
    const capacity = await market.maxBorrowable(await this.getAccountData())
    const safe = BigInt(Math.floor(Number(capacity) * MAX_BORROW_UTILIZATION))

    if (value > safe) {
      throw new InsufficientLiquidityError(value, safe)
    }

    return await this._send(market.address, 'borrow', [value], GAS_BUFFERS.borrow)
  }

  /**
   * Repays part or all of a borrow.
   *
   * @param {RepayOptions} options - The token and amount to repay.
   * @returns {Promise<RepayResult>} The hash of the repay transaction and the fee it paid.
   */
  async repay ({ token, amount }) {
    const market = await this._markets.getMarket(token)

    return await this._send(market.address, 'repayBorrow', [this._assertAmount(amount)], GAS_BUFFERS.repay)
  }

  /**
   * Reads the account's liquidity position from the comptroller.
   *
   * @returns {Promise<CompoundAccountData>} The borrowing capacity, the shortfall and the entered markets.
   * @throws {CompoundFailureCodeError} If the comptroller reports an error code instead of a position.
   */
  async getAccountData () {
    const address = await this._account.getAddress()
    const [code, liquidity, shortfall] = await this._comptroller.getAccountLiquidity(address)

    if (Number(code) !== NO_ERROR) {
      throw new CompoundFailureCodeError(Number(code), COMPTROLLER_ERROR_LABELS[Number(code)])
    }

    return { liquidity, shortfall, enteredMarkets: await this._comptroller.getAssetsIn(address) }
  }

  /** @private */
  _assertAmount (amount) {
    if (typeof amount !== 'bigint' && !Number.isInteger(amount)) throw new InvalidAmountError(amount)
    if (amount <= 0) throw new InvalidAmountError(amount)

    return BigInt(amount)
  }

  /** @private */
  async _send (to, method, args, gasBuffer) {
    const data = new Contract(to, CTOKEN_ABI).interface.encodeFunctionData(method, args)
    const gasLimit = (await this._account._provider.estimateGas({ to, data })) + gasBuffer

    return await this._account.sendTransaction({ to, data, value: 0, gasLimit })
  }
}
