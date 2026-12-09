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

import { WalletAccountReadOnly } from '@tetherto/wdk-wallet'

import LcdClient from './providers/lcd-client.js'
import { decodeBech32 } from './utils/bech32.js'
import { DEFAULT_BECH32_PREFIX, DEFAULT_FEE_DENOM, KNOWN_CHAINS } from './constants.js'
import { InvalidBech32AddressError } from './errors.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */
/** @typedef {import('@tetherto/wdk-wallet').TransactionReceipt} TransactionReceipt */
/** @typedef {import('./providers/lcd-client.js').LcdBalance} LcdBalance */
/** @typedef {import('./staking/delegation-manager.js').DelegationEntry} DelegationEntry */

/**
 * How a cosmos account reaches its chain and which limits it applies to outgoing transfers.
 *
 * @typedef {Object} CosmosWalletConfig
 * @property {string} lcdUrl - The base url of the lcd (rest) endpoint used for queries and broadcasts.
 * @property {string} [chainId] - The expected chain id; when set, the wallet refuses to sign for any other chain.
 * @property {string} [bech32Prefix] - Overrides the address prefix inferred from the chain id.
 * @property {string} [feeDenom] - Overrides the fee denomination inferred from the chain id.
 * @property {number | bigint} [transferMaxFee] - Upper bound, in base units, for the fee of a token transfer.
 */

/**
 * A bank send of the fee denomination from the account to one recipient.
 *
 * @typedef {Object} CosmosTransaction
 * @property {string} to - The bech32 address of the recipient.
 * @property {number | bigint} value - The amount to send, in base units of the fee denomination.
 * @property {string} [memo] - A free-text memo stored with the transaction.
 */

/**
 * The estimated cost of a transaction before it is signed.
 *
 * @typedef {Object} CosmosQuote
 * @property {bigint} fee - The fee the transaction would pay, in base units.
 * @property {number} gasLimit - The gas limit the fee was computed for.
 */

/**
 * Configuration applied when the caller passes no options at all; it points at no node, so only
 * address-only helpers are usable until a node url is provided.
 *
 * @type {Readonly<CosmosWalletConfig>}
 */
const EMPTY_CONFIG = Object.freeze({ lcdUrl: '' })

/**
 * The denomination returned by balance queries when the configuration doesn't name one.
 *
 * @internal
 * @type {string}
 */
const FALLBACK_BALANCE_DENOM = DEFAULT_FEE_DENOM

/**
 * A cosmos account that can be queried but can't sign. It's backed by the address alone, which makes it
 * useful for watch-only views of hub, osmosis or noble accounts.
 *
 * @implements {IWalletAccountReadOnly}
 */
export default class WalletAccountReadOnlyCosmos extends WalletAccountReadOnly {
  /**
   * Creates a read-only view of a cosmos account.
   *
   * @param {string} address - The account's bech32 address.
   * @param {CosmosWalletConfig} [config] - How to reach the chain; when omitted, only offline helpers work.
   * @throws {InvalidBech32AddressError} If the address isn't valid bech32 for the configured prefix.
   */
  constructor (address, config = EMPTY_CONFIG) {
    super(address)

    const chain = KNOWN_CHAINS[config.chainId]

    /**
     * The address prefix this account validates against.
     *
     * @protected
     * @type {string}
     */
    this._prefix = config.bech32Prefix ?? chain?.bech32Prefix ?? DEFAULT_BECH32_PREFIX

    if (decodeBech32(address).prefix !== this._prefix) {
      throw new InvalidBech32AddressError(address, this._prefix)
    }

    /**
     * The wallet configuration, with chain defaults applied.
     *
     * @protected
     * @type {CosmosWalletConfig}
     */
    this._config = { ...config, feeDenom: config.feeDenom ?? chain?.feeDenom ?? FALLBACK_BALANCE_DENOM }

    /**
     * The rest client used for queries, created lazily on first use.
     *
     * @protected
     * @type {LcdClient | undefined}
     */
    this._lcd = undefined
  }

  /**
   * Returns the account's balance in the fee denomination.
   *
   * @returns {Promise<bigint>} The spendable amount, in base units.
   */
  async getBalance () {
    const balances = await this._getLcd().getAllBalances(this._address)

    const match = balances.find(({ denom }) => denom === this._config.feeDenom)

    return match ? BigInt(match.amount) : 0n
  }

  /**
   * Returns the balance of an arbitrary denomination, including ibc vouchers ('ibc/…').
   *
   * @param {string} denom - The denomination to look up.
   * @returns {Promise<bigint>} The amount of that denomination held by the account, in base units.
   */
  async getTokenBalance (denom) {
    const { amount } = await this._getLcd().getBalance(this._address, denom)

    return BigInt(amount)
  }

  /**
   * Estimates the fee of a bank send without signing it.
   *
   * @param {CosmosTransaction} tx - The send to price.
   * @returns {Promise<CosmosQuote>} The fee and the gas limit the estimate assumed.
   */
  async quoteSendTransaction (tx) {
    const gasLimit = await this._getLcd().simulateSend(this._address, tx.to, tx.value)

    return { fee: BigInt(Math.ceil(gasLimit * 0.005)), gasLimit }
  }

  /**
   * Looks up a transaction by hash.
   *
   * @param {string} hash - The upper-case hex hash of the transaction.
   * @returns {Promise<TransactionReceipt | null>} The normalized receipt, or null if no node has indexed it.
   */
  async getTransactionReceipt (hash) {
    return await this._getLcd().getTx(hash)
  }

  /**
   * Lists every delegation the account has open, across all validators.
   *
   * @returns {Promise<DelegationEntry[]>} One entry per validator the account delegates to.
   */
  async getDelegations () {
    return await this._getLcd().getDelegations(this._address)
  }

  /**
   * Returns the lcd client, creating it the first time it's needed.
   *
   * @protected
   * @returns {LcdClient} The shared rest client for this account.
   */
  _getLcd () {
    if (!this._lcd) {
      this._lcd = new LcdClient({ baseUrl: this._config.lcdUrl })
    }

    return this._lcd
  }
}
