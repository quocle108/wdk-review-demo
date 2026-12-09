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

import { SUI_COIN_TYPE } from './constants.js'

import MultiChainRouter from './routing/multi-chain-router.js'

import { fetchCoins } from './utils/coins.js'

/** @typedef {import('@mysten/sui/client').SuiClient} SuiClient */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet').TransferOptions} TransferOptions */
/** @typedef {import('./routing/multi-chain-router.js').MultiChainConfig} MultiChainConfig */
/** @typedef {import('./utils/coins.js').OnChainCoin} OnChainCoin */
/** @typedef {import('./utils/coins.js').OnChainObjectRef} OnChainObjectRef */

/**
 * The configuration shared by read-only and signing Sui accounts.
 *
 * @typedef {Object} SuiWalletConfig
 * @property {string} [network] - The short name of the network the account works on.
 * @property {MultiChainConfig} [routing] - Overrides for the full node used on each network.
 * @property {bigint} [gasBudget] - The gas budget, in MIST, applied when a transaction does not set its own.
 */

/**
 * An event emitted by a Move call that touched the account.
 *
 * @typedef {Object} OnChainEvent
 * @property {string} type - The fully qualified Move struct type of the event.
 * @property {string} txDigest - The digest of the transaction that emitted the event.
 * @property {number} timestampMs - When the checkpoint containing the event was created, in unix milliseconds.
 */

/**
 * A summary of an object owned by the account.
 *
 * @typedef {Object} OwnedObjectSummary
 * @property {OnChainObjectRef} ref - The identifier, version and digest of the object.
 * @property {string} type - The Move type of the object, such as a coin or an NFT struct.
 */

/**
 * A read-only view of a Sui address: balances, owned objects and fee estimates, but no signing.
 */
export default class WalletAccountReadOnlySui extends WalletAccountReadOnly {
  /**
   * Creates a read-only account for an address.
   *
   * @param {string} address - The 0x-prefixed, 32-byte Sui address to observe.
   * @param {SuiWalletConfig} [config] - The network, routing and gas settings of the account.
   */
  constructor (address, config = {}) {
    super(address)

    /**
     * The network, routing and gas settings of the account.
     *
     * @protected
     * @type {SuiWalletConfig}
     */
    this._config = config

    /**
     * Routes requests to the full node of the configured network.
     *
     * @protected
     * @type {MultiChainRouter}
     */
    this._router = new MultiChainRouter(config.routing)
  }

  /**
   * The JSON-RPC client for the account's network.
   *
   * @protected
   * @type {SuiClient}
   */
  get _client () {
    return this._router.resolve(this._config.network).client
  }

  /**
   * Returns the account's balance of native SUI.
   *
   * @returns {Promise<bigint>} The total SUI held across all coin objects, in MIST.
   */
  async getBalance () {
    const { totalBalance } = await this._client.getBalance({ owner: await this.getAddress(), coinType: SUI_COIN_TYPE })

    return BigInt(totalBalance)
  }

  /**
   * Returns the account's balance of any coin type.
   *
   * @param {string} coinType - The Move type of the coin, such as '0xdba3...::usdt::USDT'.
   * @returns {Promise<bigint>} The total value held across every coin object of that type, in base units.
   */
  async getTokenBalance (coinType) {
    const { totalBalance } = await this._client.getBalance({ owner: await this.getAddress(), coinType })

    return BigInt(totalBalance)
  }

  /**
   * Lists the individual coin objects of a type, which a transaction needs to spend them.
   *
   * @param {string} [coinType] - The Move type of the coins to list (default: '0x2::sui::SUI').
   * @returns {Promise<OnChainCoin[]>} Every coin object of that type, with its reference and balance.
   */
  async getCoins (coinType = '0x2::sui::SUI') {
    return await fetchCoins(this._client, await this.getAddress(), coinType)
  }

  /**
   * Lists objects owned by the account, one page at a time.
   *
   * @param {string | null} [cursor] - The cursor returned by the previous page, or null for the first page (default: null).
   * @param {number} [limit] - The largest number of objects to return in this page (default: 25).
   * @returns {Promise<OwnedObjectSummary[]>} The owned objects in this page.
   */
  async getOwnedObjects (cursor = null, limit = 25) {
    const page = await this._client.getOwnedObjects({
      owner: await this.getAddress(),
      cursor,
      limit,
      options: { showType: true }
    })

    return page.data.map(({ data }) => ({
      ref: { objectId: data.objectId, version: data.version, digest: data.digest },
      type: data.type
    }))
  }

  /**
   * Returns recent events emitted by transactions this account sent.
   *
   * @param {number} [limit] - The largest number of events to return (default: 20).
   * @param {boolean} [newestFirst] - Whether events are ordered from the most recent one (default: true).
   * @returns {Promise<OnChainEvent[]>} The events, each with its Move type, digest and timestamp.
   */
  async getRecentEvents (limit = 20, newestFirst = true) {
    const { data } = await this._client.queryEvents({
      query: { Sender: await this.getAddress() },
      limit,
      order: newestFirst ? 'descending' : 'ascending'
    })

    return data.map(event => ({ type: event.type, txDigest: event.id.txDigest, timestampMs: Number(event.timestampMs) }))
  }

  /**
   * Estimates what sending SUI to a recipient would cost, by dry-running a transfer.
   *
   * @param {TransferOptions} options - The recipient and amount of the transfer to estimate.
   * @returns {Promise<Omit<TransactionResult, 'hash'>>} The estimated fee, in MIST.
   */
  async quoteTransfer (options) {
    const fee = await this._estimateFee(options.recipient, BigInt(options.amount))

    return { fee }
  }

  /**
   * Dry-runs a simple SUI transfer and returns the gas it would burn.
   *
   * @protected
   * @param {string} recipient - The address that would receive the SUI.
   * @param {bigint} amount - The amount that would be sent, in MIST.
   * @param {number} [bufferPercent] - The extra margin added on top of the simulated cost, in percent (default: 10).
   * @returns {Promise<bigint>} The simulated computation and storage cost, minus the storage rebate, plus the margin.
   */
  async _estimateFee (recipient, amount, bufferPercent = 10) {
    const { Transaction } = await import('@mysten/sui/transactions')
    const tx = new Transaction()
    const [coin] = tx.splitCoins(tx.gas, [amount])
    tx.transferObjects([coin], recipient)
    tx.setSender(await this.getAddress())

    const bytes = await tx.build({ client: this._client })
    const { effects } = await this._client.dryRunTransactionBlock({ transactionBlock: bytes })
    const { computationCost, storageCost, storageRebate } = effects.gasUsed
    const cost = BigInt(computationCost) + BigInt(storageCost) - BigInt(storageRebate)

    return cost + (cost * BigInt(bufferPercent)) / 100n
  }
}
