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

import algosdk from 'algosdk'

import { IndexerUnavailableError } from '../errors.js'

/** @typedef {import('algosdk').Indexer} Indexer */
/** @typedef {import('algosdk').indexerModels.Transaction} IndexerTransaction */

/**
 * Connection and paging settings for an indexer service.
 *
 * @typedef {Object} IndexerClientConfig
 * @property {string} url - The base url of the indexer service.
 * @property {string} [token] - The API key some hosted indexers require; omitted for public endpoints.
 * @property {number} [pageSize] - How many records each page request asks for (default: 100).
 */

/**
 * Filters that select which historical transfers of one account are returned; all given filters must match.
 *
 * @typedef {Object} TransferQuery
 * @property {string} address - The account whose payments and asset transfers are listed.
 * @property {bigint} [assetId] - Restricts the results to a single ASA; omit it to list algo payments.
 * @property {bigint} [minRound] - The earliest round to include in the results.
 * @property {'sender' | 'receiver'} [role] - Keeps only transfers where the address played this role.
 */

/**
 * A confirmed payment or asset transfer flattened into the fields a transaction list shows.
 *
 * @typedef {Object} TransferRecord
 * @property {string} txId - The identifier of the transfer transaction.
 * @property {string} sender - The address that signed the transfer.
 * @property {string} receiver - The address that received the funds.
 * @property {bigint} amount - The moved amount, in microalgos or in the asset's base units.
 * @property {bigint} round - The round in which the transfer was confirmed.
 */

/**
 * The position a paginated transfer search stopped at, tied to the query that produced it.
 *
 * @typedef {Object} IndexerCursor
 * @property {string} token - The opaque next-page token handed back by the indexer.
 * @property {string} query - A fingerprint of the query the token belongs to, so tokens are not reused across queries.
 */

/**
 * The indexed round observed during the last health poll and when it was taken.
 *
 * @typedef {Object} IndexerLag
 * @property {bigint} indexedRound - The newest round the indexer has processed.
 * @property {number} observedAt - When the round was read, as a unix timestamp in milliseconds.
 */

/**
 * Reads account history from an Algorand indexer and converts it into wallet-friendly records.
 */
export default class IndexerClient {
  /**
   * Creates an indexer reader.
   *
   * @param {IndexerClientConfig} config - The indexer endpoint and paging preferences.
   */
  constructor (config) {
    /**
     * The endpoint and paging preferences given at construction.
     *
     * @protected
     * @type {IndexerClientConfig}
     */
    this._config = config

    /**
     * The sdk indexer instance; stays empty until the first query is made.
     *
     * @protected
     * @type {Indexer | undefined}
     */
    this._indexer = undefined

    /**
     * The paging position left over from the last {@link getTransfers} call, used by {@link getNextTransfers}.
     *
     * @protected
     * @type {IndexerCursor | undefined}
     */
    this._cursor = undefined

    /**
     * How far behind the chain tip the indexer was the last time its health was polled.
     *
     * @protected
     * @type {IndexerLag | undefined}
     */
    this._lag = undefined

    /**
     * The query used for the previous page, kept so the next page asks for the same records.
     *
     * @protected
     * @type {TransferQuery | undefined}
     */
    this._lastQuery = undefined
  }

  /**
   * Builds the sdk indexer on demand.
   *
   * @protected
   * @returns {Indexer} The shared indexer instance bound to the configured endpoint.
   */
  _getIndexer () {
    if (!this._indexer) {
      this._indexer = new algosdk.Indexer(this._config.token ?? '', this._config.url, '')
    }

    return this._indexer
  }

  /**
   * Lists the first page of transfers that match a query.
   *
   * @param {TransferQuery} query - Which account, asset and rounds to look at.
   * @returns {Promise<TransferRecord[]>} The matching transfers, newest first.
   * @throws {IndexerUnavailableError} If the indexer can't answer the request.
   */
  async getTransfers (query) {
    this._lastQuery = query
    this._cursor = undefined

    return this._fetchPage(query)
  }

  /**
   * Continues the listing started by the most recent {@link getTransfers} call.
   *
   * @returns {Promise<TransferRecord[]>} The following page, or an empty list once every record was returned.
   * @throws {IndexerUnavailableError} If no listing has been started with getTransfers yet.
   * @throws {IndexerUnavailableError} If the indexer can't answer the request.
   */
  async getNextTransfers () {
    if (!this._lastQuery) {
      throw new IndexerUnavailableError('Call getTransfers before asking for the next page.')
    }

    if (!this._cursor) {
      return []
    }

    return this._fetchPage(this._lastQuery, this._cursor.token)
  }

  /**
   * Reports how many rounds behind the node the indexer currently is.
   *
   * @param {bigint} tipRound - The latest round reported by an algod node.
   * @returns {Promise<bigint>} The number of rounds the indexer has not processed yet.
   * @throws {IndexerUnavailableError} If the indexer health endpoint fails.
   */
  async getRoundsBehind (tipRound) {
    try {
      const health = await this._getIndexer().makeHealthCheck().do()
      this._lag = { indexedRound: BigInt(health.round), observedAt: Date.now() }
    } catch (error) {
      throw new IndexerUnavailableError('The indexer health check failed.', { cause: error })
    }

    const behind = tipRound - this._lag.indexedRound

    return behind > 0n ? behind : 0n
  }

  /**
   * Requests one page of results and remembers where the next page starts.
   *
   * @protected
   * @param {TransferQuery} query - The filters applied to the search.
   * @param {string} [next] - The page token returned by the previous request, if any.
   * @returns {Promise<TransferRecord[]>} The decoded records of the requested page.
   * @throws {IndexerUnavailableError} If the request fails.
   */
  async _fetchPage (query, next) {
    let search = this._getIndexer()
      .searchForTransactions()
      .address(query.address)
      .limit(this._config.pageSize ?? 100)

    if (query.assetId !== undefined) search = search.assetID(query.assetId)
    if (query.minRound !== undefined) search = search.minRound(query.minRound)
    if (query.role) search = search.addressRole(query.role)
    if (next) search = search.nextToken(next)

    let page

    try {
      page = await search.do()
    } catch (error) {
      throw new IndexerUnavailableError('The indexer rejected the transfer search.', { cause: error })
    }

    this._cursor = page.nextToken
      ? { token: page.nextToken, query: JSON.stringify(query, (_, v) => typeof v === 'bigint' ? v.toString() : v) }
      : undefined

    return page.transactions.map(IndexerClient._toRecord)
  }

  /** @private */
  static _toRecord (/** @type {IndexerTransaction} */ tx) {
    const payment = tx.paymentTransaction
    const axfer = tx.assetTransferTransaction

    return {
      txId: tx.id,
      sender: tx.sender,
      receiver: payment?.receiver ?? axfer?.receiver,
      amount: BigInt(payment?.amount ?? axfer?.amount ?? 0),
      round: BigInt(tx.confirmedRound)
    }
  }
}
