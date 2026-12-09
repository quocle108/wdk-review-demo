// Copyright 2024 Tether Operations Limited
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

import { WalletAccountReadOnly } from '@tetherto/wdk-wallet'

import HorizonClient from './providers/horizon-client.js'
import { BASE_RESERVE_STROOPS, NETWORK_PRESETS } from './constants.js'
import { AccountNotFoundError } from './errors.js'

/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet').TransferOptions} TransferOptions */
/** @typedef {import('@tetherto/wdk-wallet').TransferResult} TransferResult */

/** @typedef {import('./providers/horizon-client.js').HorizonAccountRecord} HorizonAccountRecord */

/**
 * Network selection and spending limits shared by read-only and signing Stellar accounts.
 *
 * @typedef {Object} StellarWalletConfig
 * @property {string} [network] - The short name of a preset network, such as 'testnet' or 'mainnet'.
 * @property {string} [horizonUrl] - A Horizon endpoint that overrides the one from the preset.
 * @property {number | bigint} [transferMaxFee] - The highest total fee, in stroops, that a transfer may pay.
 */

/**
 * A breakdown of what part of an account's lumen balance can actually be spent.
 *
 * @typedef {Object} SpendableBalance
 * @property {bigint} total - The full native balance, in stroops.
 * @property {bigint} locked - The stroops held back by the minimum balance and by selling liabilities.
 * @property {bigint} spendable - The stroops that can leave the account in a payment right now.
 */

/**
 * The number of base reserves that every account locks before it owns any subentry.
 *
 * @type {bigint}
 */
const ACCOUNT_BASE_ENTRIES = 2n

/**
 * The network used when the configuration names none.
 *
 * @internal
 * @type {string}
 */
export const FALLBACK_NETWORK = 'mainnet'

/**
 * A read-only view of a Stellar account. It can query balances, trustlines and transaction status from Horizon,
 * but it holds no secret key and cannot sign.
 */
export class WalletAccountReadOnlyStellar extends WalletAccountReadOnly {
  /**
   * Creates a read-only handle for the given account.
   *
   * @param {string} address - The account's G-address.
   * @param {StellarWalletConfig} [config] - Network and fee settings for the account.
   */
  constructor (address, config = {}) {
    super(address)

    const preset = NETWORK_PRESETS[config.network ?? FALLBACK_NETWORK]

    /**
     * The wallet's configuration, as passed to the constructor.
     *
     * @protected
     * @type {StellarWalletConfig}
     */
    this._config = config

    /** @private */
    this._horizon = new HorizonClient(config.horizonUrl ?? preset.horizonUrl)
  }

  /**
   * Returns the account's native balance in stroops.
   *
   * @returns {Promise<bigint>} The lumen balance in stroops, including the part locked by the reserve.
   */
  async getBalance () {
    const record = await this._loadAccount()
    const native = record.balances.find(b => b.asset_type === 'native')

    return toStroops(native.balance)
  }

  /**
   * Returns the balance of an issued asset that the account holds through a trustline.
   *
   * @param {string} tokenAddress - The asset in `CODE:ISSUER` form.
   * @returns {Promise<bigint>} The trustline balance in the asset's smallest unit, or 0n when no trustline exists.
   */
  async getTokenBalance (tokenAddress) {
    const [code, issuer] = tokenAddress.split(':')
    const record = await this._loadAccount()
    const line = record.balances.find(b => b.asset_code === code && b.asset_issuer === issuer)

    return line ? toStroops(line.balance) : 0n
  }

  /**
   * Splits the native balance into the reserved part and the part that can be sent.
   *
   * @returns {Promise<SpendableBalance>} The total, locked and spendable stroop amounts.
   */
  async getSpendableBalance () {
    const record = await this._loadAccount()
    const native = record.balances.find(b => b.asset_type === 'native')
    const total = toStroops(native.balance)
    const entries = ACCOUNT_BASE_ENTRIES + BigInt(record.subentry_count)
    const locked = entries * BASE_RESERVE_STROOPS + toStroops(native.selling_liabilities)

    return { total, locked, spendable: total > locked ? total - locked : 0n }
  }

  /**
   * Estimates what a transfer would cost without sending it.
   *
   * @param {TransferOptions} options - The transfer to price.
   * @returns {Promise<Omit<TransferResult, 'hash'>>} The fee the transfer would pay, in stroops.
   */
  async quoteTransfer (options) {
    const baseFee = await this._horizon.getFeeStatsMode()

    return { fee: BigInt(baseFee) }
  }

  /**
   * Fetches the ledger result of a submitted transaction.
   *
   * @param {string} hash - The hex hash of the transaction.
   * @returns {Promise<TransactionResult | null>} The transaction result, or null if Horizon has not seen it yet.
   */
  async getTransactionReceipt (hash) {
    return await this._horizon.getTransaction(hash)
  }

  /**
   * Loads the account record from Horizon.
   *
   * @protected
   * @returns {Promise<HorizonAccountRecord>} The account record with balances, signers and sequence number.
   * @throws {AccountNotFoundError} If the account has not been funded yet.
   */
  async _loadAccount () {
    const record = await this._horizon.getAccount(this._address)

    if (!record) {
      throw new AccountNotFoundError(this._address)
    }

    return record
  }
}

/**
 * Converts a decimal amount string from Horizon into an integer count of the smallest unit.
 *
 * @param {string} amount - The decimal amount with up to seven fractional digits.
 * @returns {bigint} The amount scaled by ten million.
 */
function toStroops (amount) {
  const [whole, fraction = ''] = amount.split('.')

  return BigInt(whole) * 10_000_000n + BigInt(fraction.padEnd(7, '0'))
}
