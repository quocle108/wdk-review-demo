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

import { StarknetRpcError } from '../errors.js'

/** @typedef {import('../types.js').OnChainLocation} OnChainLocation */
/** @typedef {import('../types.js').OnChainEventFilter} OnChainEventFilter */

/**
 * How the rpc client reaches starknet nodes and how hard it tries before giving up.
 *
 * @typedef {Object} RpcClientOptions
 * @property {Array<string>} urls - The node endpoints, tried in order on failure.
 * @property {number} [timeout] - The per-request timeout, in milliseconds.
 * @property {number} [retries] - How many times a request is retried on another endpoint.
 */

/**
 * A raw event as returned by starknet_getEvents.
 *
 * @typedef {Object} OnChainEvent
 * @property {string} fromAddress - The contract that emitted the event.
 * @property {string[]} keys - The indexed event keys.
 * @property {string[]} data - The non-indexed event data.
 * @property {OnChainLocation} location - Where the emitting transaction sits on chain.
 */

/**
 * A json-rpc client for starknet nodes with failover between several endpoints (see [EIP-712](https://eips.ethereum.org/EIPS/eip-712)).
 */
export class StarknetRpcClient {
  /**
   * Creates a client over one or more node endpoints.
   *
   * @param {RpcClientOptions} options - The endpoints and retry policy.
   */
  constructor (options) {
    /** @private */

    this._urls = options.urls

    /** @private */
    this._timeout = options.timeout ?? 10_000

    /** @private */

    this._retries = options.retries ?? options.urls.length - 1

    /** @private */
    this._active = 0
  }

  /**
   * Sends a json-rpc request, moving to the next endpoint if the current one fails.
   *
   * @param {string} method - The rpc method name, such as starknet_call.
   * @param {Array<unknown>} [params] - The positional parameters of the request.
   * @returns {Promise<unknown>} The result field of the json-rpc response.
   * @throws {StarknetRpcError} If every endpoint failed.
   */
  async request (method, params = []) {
    let lastError

    for (let attempt = 0; attempt <= this._retries; attempt++) {
      const url = this._urls[(this._active + attempt) % this._urls.length]
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: AbortSignal.timeout(this._timeout)
        })
        const body = await response.json()
        if (body.error) {
          throw new StarknetRpcError(body.error.message, body.error.code)
        }
        this._active = (this._active + attempt) % this._urls.length
        return body.result
      } catch (error) {
        lastError = error
      }
    }

    throw new StarknetRpcError(lastError?.message ?? 'All endpoints failed.')
  }

  /**
   * Returns the height of the newest block.
   *
   * @param {string} [tag] - The block tag to resolve, either 'latest' or 'pending' (default: 'latest').
   * @returns {Promise<number>} The block number the node currently reports for the tag.
   */
  async getBlockNumber (tag = 'latest') {
    const block = await this.request('starknet_getBlockWithTxHashes', [tag])
    return block.block_number
  }

  /**
   * Locates a transaction inside its block.
   *
   * @param {string} transactionHash - The transaction to locate.
   * @returns {Promise<import('../types.js').OnChainLocation | undefined>} The block and index of the transaction, or undefined if it is not yet included.
   */
  async getTransactionLocation (transactionHash) {
    const receipt = await this.request('starknet_getTransactionReceipt', [transactionHash])

    if (!receipt.block_hash) {
      return undefined
    }

    const block = await this.request('starknet_getBlockWithTxHashes', [{ block_hash: receipt.block_hash }])

    return {
      blockHash: receipt.block_hash,
      blockNumber: receipt.block_number,
      index: block.transactions.indexOf(transactionHash)
    }
  }

  /**
   * Collects every event matching a filter, following continuation tokens.
   *
   * @param {OnChainEventFilter} filter - The emitting contract, keys and block range.
   * @param {number} [chunkSize] - How many events the node returns per page (default: 1000).
   * @param {number} [maxPages] - A hard stop on the number of pages followed (default: 50).
   * @returns {Promise<OnChainEvent[]>} The matching events in chain order.
   */
  async getEvents (filter, chunkSize = 1000, maxPages = 50) {
    const events = []
    let token

    for (let page = 0; page < maxPages; page++) {
      const result = await this.request('starknet_getEvents', [{
        address: filter.contractAddress,
        keys: [filter.keys],
        from_block: { block_number: filter.fromBlock },
        to_block: filter.toBlock === 'latest' ? 'latest' : { block_number: filter.toBlock },
        chunk_size: chunkSize,
        continuation_token: token
      }])

      for (const e of result.events) {
        events.push({
          fromAddress: e.from_address,
          keys: e.keys,
          data: e.data,
          location: { blockHash: e.block_hash, blockNumber: e.block_number, index: -1 }
        })
      }

      token = result.continuation_token
      if (!token) {
        break
      }
    }

    return events
  }

  /**
   * Reads one storage slot of a contract.
   *
   * @param {string} contractAddress - The contract owning the storage.
   * @param {string} key - The storage key, as a felt.
   * @param {string} [blockId='latest'] - The block at which the slot is read.
   * @returns {Promise<string>} The felt stored in the slot.
   */
  async getStorageAt (contractAddress, key, blockId = 'latest') {
    return this.request('starknet_getStorageAt', [contractAddress, key, blockId])
  }

  /**
   * Checks whether the node has caught up with the network head.
   *
   * @param {number} [maxLag] - The number of blocks the node may trail behind before it counts as syncing (default: 3).
   * @returns {Promise<boolean>} True when the node is close enough to the head.
   */
  async isSynced (maxLag = 3) {
    const status = await this.request('starknet_syncing')

    if (status === false) {
      return true
    }

    return Number(status.highest_block_num) - Number(status.current_block_num) <= maxLag
  }
}
