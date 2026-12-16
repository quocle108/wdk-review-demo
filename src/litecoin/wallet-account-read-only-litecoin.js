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

import { address as ltcAddress } from 'bitcoinjs-lib'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'

import ElectrumTlsClient from './transports/electrum-client.js'
import { selectCoins } from './utils/coin-selection.js'
import { FALLBACK_FEE_RATES, LITECOIN_MAINNET } from './constants.js'
import { InvalidLitecoinAddressError } from './errors.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */
/** @typedef {import('@tetherto/wdk-wallet').TransactionReceipt} TransactionReceipt */
/** @typedef {import('bitcoinjs-lib').Network} Network */
/** @typedef {import('./transports/electrum-client.js').IElectrumClient} IElectrumClient */
/** @typedef {import('./transports/electrum-client.js').ElectrumServerConfig} ElectrumServerConfig */
/** @typedef {import('./transports/electrum-client.js').ElectrumUnspent} ElectrumUnspent */

/**
 * The network a litecoin account lives on and the server it reads chain data from.
 *
 * @typedef {Object} LitecoinWalletConfig
 * @property {ElectrumServerConfig | IElectrumClient} [electrum] - The electrum server to use, or an already-built client.
 * @property {'mainnet' | 'testnet'} [network='mainnet'] - The network the account lives on.
 * @property {number | bigint} [transferMaxFee] - The largest fee, in litoshis, the account accepts for a transfer.
 */

/**
 * A single-recipient litecoin payment.
 *
 * @typedef {Object} LitecoinTransaction
 * @property {string} to - The recipient's litecoin address.
 * @property {number | bigint} value - The amount to send, in litoshis.
 * @property {number} [confirmationTarget] - The number of blocks the transaction should confirm within (default: 3).
 */

/**
 * What a payment would cost once coin selection has run.
 *
 * @typedef {Object} CachedLitecoinFeeQuote
 * @property {bigint} fee - The fee the transaction would pay, in litoshis.
 * @property {number} inputCount - How many unspent outputs coin selection picked.
 */

/**
 * The public electrum server used when the caller doesn't configure one.
 *
 * @type {ElectrumServerConfig}
 */
const DEFAULT_ELECTRUM_SERVER = Object.freeze({ host: 'electrum.ltc.xurious.com', port: 50002 })

/**
 * The confirmation target used for fee estimation when none is given.
 *
 * @private
 * @type {number}
 */
const DEFAULT_CONFIRMATION_TARGET = 3

/**
 * Electrum returns fee estimates in ltc per kilobyte; this converts them to litoshis per virtual byte.
 *
 * @internal
 * @type {number}
 */
const LTC_PER_KB_TO_LITOSHI_PER_VB = 100_000

/**
 * A watch-only litecoin account. It can read balances, history and fee estimates for an address, but holds
 * no key and can't sign.
 *
 * @implements {IWalletAccountReadOnly}
 * @extends {WalletAccountReadOnly}
 */
export default class WalletAccountReadOnlyLitecoin extends WalletAccountReadOnly {
  /**
   * Creates a watch-only account.
   *
   * @param {string} address - A native segwit ('ltc1…'), p2sh ('M…') or legacy ('L…') address.
   * @param {LitecoinWalletConfig} [config] - The network and electrum server to use.
   * @throws {InvalidLitecoinAddressError} If the address doesn't belong to the configured network.
   */
  constructor (address, config = {}) {
    super(address)

    /**
     * The bitcoinjs network parameters of the account.
     *
     * @protected
     * @type {Object}
     */
    this._network = LITECOIN_MAINNET

    try {
      ltcAddress.toOutputScript(address, this._network)
    } catch (error) {
      throw new InvalidLitecoinAddressError(`'${address}' is not a litecoin address.`, { cause: error })
    }

    /**
     * The electrum client every query goes through.
     *
     * @protected
     * @type {IElectrumClient}
     */
    this._electrum = typeof config.electrum?.listUnspent === 'function'
      ? config.electrum
      : new ElectrumTlsClient(config.electrum ?? DEFAULT_ELECTRUM_SERVER)

    /** @private */

    this._config = config
  }

  /**
   * Returns the confirmed balance of the address.
   *
   * @returns {Promise<bigint>} The sum of all confirmed unspent outputs, in litoshis.
   */
  async getBalance () {
    const utxos = await this._getUtxos()

    return utxos.filter(({ height }) => height > 0).reduce((sum, { value }) => sum + value, 0n)
  }

  /**
   * Estimates the fee of a send without building it.
   *
   * @param {LitecoinTransaction} tx - The send to price.
   * @returns {Promise<{ fee: bigint, inputCount: number }>} The fee and the number of inputs coin selection would use.
   */
  async quoteSendTransaction (tx) {
    const feeRate = await this._estimateFeeRate(tx.confirmationTarget ?? DEFAULT_CONFIRMATION_TARGET)
    const { inputs, fee } = selectCoins(await this._getUtxos(), BigInt(tx.value), feeRate)

    return { fee, inputCount: inputs.length }
  }

  /**
   * Looks up a transaction by id.
   *
   * @param {string} hash - The transaction id, hex encoded.
   * @returns {Promise<TransactionReceipt | null>} The receipt, or null when the server doesn't know the transaction.
   */
  async getTransactionReceipt (hash) {
    return await this._electrum.getTransaction?.(hash) ?? null
  }

  /**
   * Returns the unspent outputs of this account's address.
   *
   * @protected
   * @returns {Promise<Array<ElectrumUnspent>>} The outputs electrum reports for the address's script hash.
   */
  async _getUtxos () {
    const script = ltcAddress.toOutputScript(this._address, this._network)
    const scriptHash = bytesToHex(sha256(script).reverse())

    return await this._electrum.listUnspent(scriptHash)
  }

  /**
   * Asks the server for a fee rate.
   *
   * @protected
   * @param {number} target - The confirmation target, in blocks.
   * @returns {Promise<bigint>} The fee rate in litoshis per virtual byte, or the fallback rate if estimation fails.
   */
  async _estimateFeeRate (target) {
    const perKb = await this._electrum.estimateFee?.(target)

    if (!perKb || perKb < 0) {
      return FALLBACK_FEE_RATES.normal
    }

    return BigInt(Math.ceil(perKb * LTC_PER_KB_TO_LITOSHI_PER_VB))
  }
}
