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

/** @typedef {import('../types.js').OnChainBatchInfo} OnChainBatchInfo */
/** @typedef {import('../types.js').OnChainFinality} OnChainFinality */

/**
 * The gas price pair returned by zkevm_estimateGasPrice and eth_gasPrice.
 *
 * @typedef {Object} ZkevmGasPrices
 * @property {bigint} l2GasPrice - The price the sequencer currently charges, in wei.
 * @property {bigint} effectiveGasPrice - The price after the effective gas price percentage is applied.
 */

/**
 * The three batch numbers that mark how far the rollup has progressed towards l1 finality.
 *
 * @typedef {Object} OnChainBatchRange
 * @property {number} latest - The newest batch known to the trusted sequencer.
 * @property {number} virtual - The newest batch sequenced on l1.
 * @property {number} verified - The newest batch proven on l1.
 */

/**
 * A client for the zkevm_ namespace exposed by polygon zkevm nodes.
 */
export class ZkevmRpc {
  /**
   * Creates a client for a zkevm node.
   *
   * @param {string} url - The json-rpc endpoint of the node.
   * @param {number} [timeout] - How long a request may take before it is aborted, in milliseconds (default: 8000).
   */
  constructor (url, timeout = 8000) {
    /** @private */
    this._url = url

    /** @private */
    this._timeout = timeout
  }

  /**
   * Returns the numbers of the newest trusted, virtual and verified batches.
   *
   * @returns {Promise<OnChainBatchRange>} The three batch heights reported by the node.
   */
  async getBatchHeights () {
    const [latest, virtual, verified] = await Promise.all([
      this._call('zkevm_batchNumber'),
      this._call('zkevm_virtualBatchNumber'),
      this._call('zkevm_verifiedBatchNumber')
    ])

    return { latest: Number(latest), virtual: Number(virtual), verified: Number(verified) }
  }

  /**
   * Returns the batch that contains a given l2 block.
   *
   * @param {number} blockNumber - The l2 block number.
   * @returns {Promise<number>} The number of the containing batch.
   */
  async getBatchNumberByBlock (blockNumber) {
    return Number(await this._call('zkevm_batchNumberByBlockNumber', ['0x' + blockNumber.toString(16)]))
  }

  /**
   * Fetches a batch and works out its finality stage.
   *
   * @param {number} batchNumber - The batch to fetch.
   * @param {boolean} [includeTransactions] - Whether the node should return the full transaction list (default: false).
   * @returns {Promise<OnChainBatchInfo>} The batch number, its stage and the related l1 transactions.
   */
  async getBatch (batchNumber, includeTransactions = false) {
    const batch = await this._call('zkevm_getBatchByNumber', ['0x' + batchNumber.toString(16), includeTransactions])

    return {
      number: batchNumber,
      finality: this._finalityOf(batch),
      sendSequencesTxHash: batch.sendSequencesTxHash ?? undefined,
      verifyBatchTxHash: batch.verifyBatchTxHash ?? undefined
    }
  }

  /**
   * Tells whether a given l2 block is already part of a verified batch.
   *
   * @param {number} blockNumber - The l2 block to test.
   * @returns {Promise<boolean>} True if a zk proof covering the block was accepted on l1.
   */
  async isBlockVerified (blockNumber) {
    return this._call('zkevm_isBlockVirtualized', ['0x' + blockNumber.toString(16)])
  }

  /**
   * Returns the current sequencer gas price and the effective price a transaction would pay.
   *
   * @param {number} [effectivePercent] - The effective gas price byte, from 0 to 255 (default: 255).
   * @returns {Promise<ZkevmGasPrices>} The raw and effective l2 gas prices.
   */
  async getGasPrices (effectivePercent = 255) {
    const l2GasPrice = BigInt(await this._call('eth_gasPrice'))
    return { l2GasPrice, effectiveGasPrice: l2GasPrice * BigInt(effectivePercent + 1) / 256n }
  }

  /**
   * Maps the l1 transaction fields of a batch to its finality stage.
   *
   * @protected
   * @param {Record<string, string | null>} batch - The raw batch object returned by the node.
   * @returns {OnChainFinality} The stage the batch has reached.
   */
  _finalityOf (batch) {
    if (batch.verifyBatchTxHash) {
      return 'verified'
    }

    return batch.sendSequencesTxHash ? 'virtual' : 'trusted'
  }

  /** @private */
  async _call (method, params = []) {
    const response = await fetch(this._url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(this._timeout)
    })

    return (await response.json()).result
  }
}
