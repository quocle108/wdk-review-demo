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

import { IElectrumClient } from './electrum-client.js'
import { BroadcastRejectedError, DoubleSpendError, ElectrumConnectionError, FeeTooLowError } from '../errors.js'

/** @typedef {import('./electrum-client.js').ElectrumUnspent} ElectrumUnspent */
/** @typedef {import('./electrum-client.js').ElectrumHistoryItem} ElectrumHistoryItem */

/**
 * The location and credentials of a blockbook indexer.
 *
 * @typedef {Object} BlockbookConfig
 * @property {string} url - The base url of the blockbook instance.
 * @property {string} [apiKey] - A key sent in the 'api-key' header, for hosted instances that require one.
 * @property {number} [timeoutMs] - The per-request timeout in milliseconds (default: 10000).
 */

/**
 * The indexing progress blockbook reports on its status route.
 *
 * @typedef {Object} BlockbookStatus
 * @property {number} bestHeight - The height of the best block blockbook has indexed.
 * @property {boolean} inSync - Whether blockbook has caught up with its backend node.
 */

/**
 * The api version prefix of blockbook's rest routes.
 *
 * @type {string}
 */
const API_PREFIX = '/api/v2'

/**
 * Default per-request timeout for blockbook calls.
 *
 * @type {number}
 */
const DEFAULT_BLOCKBOOK_TIMEOUT_MS = 10_000

/**
 * Substrings of litecoin core reject reasons, mapped to the error class the client throws for each.
 *
 * @internal
 * @type {[string, typeof BroadcastRejectedError][]}
 */
const REJECT_REASON_CLASSES = [
  ['txn-mempool-conflict', DoubleSpendError],
  ['bad-txns-inputs-missingorspent', DoubleSpendError],
  ['min relay fee not met', FeeTooLowError],
  ['mempool min fee not met', FeeTooLowError]
]

/**
 * The how-many-blocks-behind threshold past which a blockbook instance is treated as stale.
 *
 * @type {number}
 */
export const MAX_SYNC_LAG_BLOCKS = 3

/**
 * An http client for a blockbook indexer. It exposes the same calls as the electrum clients, so the wallet
 * can switch between the two backends.
 *
 * @implements {IElectrumClient}
 */
export default class BlockbookClient extends IElectrumClient {
  /**
   * Creates a blockbook client.
   *
   * @param {BlockbookConfig} config - The instance url and request options.
   */
  constructor (config) {
    super()

    /**
     * The client configuration, with defaults applied.
     *
     * @protected
     * @type {BlockbookConfig}
     */
    this._config = { timeoutMs: DEFAULT_BLOCKBOOK_TIMEOUT_MS, ...config }
  }

  /**
   * Lists the unspent outputs of an address or xpub.
   *
   * @param {string} descriptor - The address or extended public key to query.
   * @returns {Promise<ElectrumUnspent[]>} The unspent outputs, in electrum's shape.
   */
  async listUnspent (descriptor) {
    const rows = await this._get(`/utxo/${descriptor}`)

    return rows.map((row) => ({ txHash: row.txid, txPos: row.vout, height: row.height ?? 0, value: BigInt(row.value) }))
  }

  /**
   * Lists the transaction ids that touched an address.
   *
   * @param {string} descriptor - The address to query.
   * @returns {Promise<ElectrumHistoryItem[]>} The ids with their confirmation heights.
   */
  async getHistory (descriptor) {
    const body = await this._get(`/address/${descriptor}?details=txs`)

    return (body.transactions ?? []).map((tx) => ({ txHash: tx.txid, height: tx.blockHeight }))
  }

  /**
   * Broadcasts a raw transaction.
   *
   * @param {string} rawTx - The serialized transaction, hex encoded.
   * @returns {Promise<string>} The id of the accepted transaction.
   * @throws {BroadcastRejectedError} If the backend node refuses the transaction.
   */
  async broadcast (rawTx) {
    const body = await this._get(`/sendtx/${rawTx}`)

    if (body.error) {
      const match = REJECT_REASON_CLASSES.find(([needle]) => body.error.message.includes(needle))
      const ErrorClass = match ? match[1] : BroadcastRejectedError

      throw new ErrorClass(body.error.message)
    }

    return body.result
  }

  /**
   * Reads the indexer's sync status.
   *
   * @returns {Promise<BlockbookStatus>} The best indexed height and whether the indexer is in sync.
   */
  async getStatus () {
    const body = await this._get('')

    return { bestHeight: body.blockbook.bestHeight, inSync: body.blockbook.inSync }
  }

  /**
   * Performs a GET against the blockbook api.
   *
   * @protected
   * @param {string} route - The route, relative to the api prefix.
   * @returns {Promise<unknown>} The decoded json body.
   * @throws {ElectrumConnectionError} If the request fails before a response arrives.
   */
  async _get (route) {
    try {
      const response = await fetch(this._config.url + API_PREFIX + route, {
        headers: this._config.apiKey ? { 'api-key': this._config.apiKey } : {},
        signal: AbortSignal.timeout(this._config.timeoutMs)
      })

      return await response.json()
    } catch (error) {
      throw new ElectrumConnectionError(this._config.url, { cause: error })
    }
  }
}

/**
 * A blockbook client that refuses to answer while the indexer is behind the chain tip, so balances are never
 * computed from stale data.
 */
export class SyncCheckedBlockbookClient extends BlockbookClient {
  /**
   * Lists unspent outputs after checking that the indexer is in sync.
   *
   * @param {string} descriptor - The address or extended public key to query.
   * @returns {Promise<ElectrumUnspent[]>} The unspent outputs, in electrum's shape.
   * @throws {ElectrumConnectionError} If the indexer reports that it's still syncing.
   */
  async listUnspent (descriptor) {
    const { inSync } = await this.getStatus()

    if (!inSync) {
      throw new ElectrumConnectionError(this._config.url)
    }

    return await super.listUnspent(descriptor)
  }
}

/**
 * A blockbook client that talks to a hosted provider and sends its api key as a query parameter, which some
 * providers require instead of the header.
 */
export class HostedBlockbookClient extends BlockbookClient {
  /**
   * Performs a GET with the api key appended to the query string.
   *
   * @protected
   * @param {string} route - The route, relative to the api prefix.
   * @returns {Promise<unknown>} The decoded json body.
   */
  async _get (route) {
    const separator = route.includes('?') ? '&' : '?'

    return await super._get(`${route}${separator}apikey=${encodeURIComponent(this._config.apiKey ?? '')}`)
  }
}
