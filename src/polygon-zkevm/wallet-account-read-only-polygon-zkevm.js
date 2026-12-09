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

import { Contract, JsonRpcProvider, verifyTypedData } from 'ethers'

import { ZkevmRpc } from './providers/zkevm-rpc.js'

import { BatchNotVerifiedError } from './errors.js'

/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('./types.js').PolygonZkevmWalletConfig} PolygonZkevmWalletConfig */
/** @typedef {import('./types.js').TypedDataPayload} TypedDataPayload */
/** @typedef {import('./types.js').OnChainBatchInfo} OnChainBatchInfo */
/** @typedef {import('./types.js').OnChainFinality} OnChainFinality */

/**
 * One token movement in the history of an account.
 *
 * @typedef {Object} ZkevmTransferEntry
 * @property {string} hash - The transaction that moved the tokens.
 * @property {string} counterparty - The other side of the transfer.
 * @property {bigint} amount - The amount of tokens moved.
 * @property {'in' | 'out'} direction - Whether the account received or sent the tokens.
 */

/**
 * The finality details attached to a transaction on polygon zkevm.
 *
 * @typedef {Object} OnChainTransactionStatus
 * @property {string} hash - The l2 transaction hash.
 * @property {number} blockNumber - The l2 block that included the transaction.
 * @property {import('./types.js').OnChainBatchInfo} batch - The batch that contains the block.
 */

const ERC20_ABI = [
  'function balanceOf(address owner) view returns (uint256)',
  'event Transfer(address indexed from, address indexed to, uint256 value)'
]

/**
 * A read-only polygon zkevm account that can inspect balances, history and batch finality.
 */
export default class WalletAccountReadOnlyPolygonZkevm extends WalletAccountReadOnly {
  /**
   * Creates a read-only account for an address on polygon zkevm.
   *
   * @param {string} address - The externally owned or smart account address.
   * @param {PolygonZkevmWalletConfig | undefined} config - The node and bundler settings.
   */
  constructor (address, config = {}) {
    super(address)

    /**
     * The configuration the account was created with.
     *
     * @protected
     * @type {PolygonZkevmWalletConfig}
     */
    this._config = config

    /**
     * The ethers provider for standard eth_ calls.
     *
     * @protected
     * @type {JsonRpcProvider | null}
     */
    this._provider = null

    /** @private */
    this._zkevm = new ZkevmRpc(config.provider)

    if (config.provider) {
      this._provider = new JsonRpcProvider(config.provider)
    }
  }

  /**
   * Returns the native ETH balance of the account.
   *
   * @param {string | number} [blockTag='latest'] - The block at which the balance is read.
   * @returns {Promise<bigint>} The balance, in wei.
   */
  async getBalance (blockTag = 'latest') {
    return this._provider.getBalance(await this.getAddress(), blockTag)
  }

  /**
   * Returns the balance of an erc-20 token held by the account.
   *
   * @param {string} tokenAddress - The token contract.
   * @returns {Promise<bigint>} The token balance, in base units.
   */
  async getTokenBalance (tokenAddress) {
    const token = new Contract(tokenAddress, ERC20_ABI, this._provider)
    return token.balanceOf(await this.getAddress())
  }

  /**
   * Lists erc-20 transfers in and out of the account, newest first.
   *
   * @param {string} tokenAddress - The token whose Transfer logs are read.
   * @param {number} [lookbackBlocks] - How many blocks behind the head are scanned (default: 50_000).
   * @param {number | undefined} maxEntries - The cap on returned entries (default: 20).
   * @returns {Promise<ZkevmTransferEntry[]>} The transfers touching the account.
   */
  async getTransfers (tokenAddress, lookbackBlocks = 50_000, maxEntries = 20) {
    const address = await this.getAddress()
    const token = new Contract(tokenAddress, ERC20_ABI, this._provider)
    const head = await this._provider.getBlockNumber()
    const from = Math.max(0, head - lookbackBlocks)

    const [incoming, outgoing] = await Promise.all([
      token.queryFilter(token.filters.Transfer(null, address), from, head),
      token.queryFilter(token.filters.Transfer(address, null), from, head)
    ])

    return [
      ...incoming.map(log => ({ hash: log.transactionHash, counterparty: log.args.from, amount: log.args.value, direction: 'in', block: log.blockNumber })),
      ...outgoing.map(log => ({ hash: log.transactionHash, counterparty: log.args.to, amount: log.args.value, direction: 'out', block: log.blockNumber }))
    ]
      .sort((a, b) => b.block - a.block)
      .slice(0, maxEntries)
  }

  /**
   * Reports how final a transaction is, from trusted sequencing to l1 verification.
   *
   * @param {string} hash - The l2 transaction hash.
   * @returns {Promise<OnChainTransactionStatus>} The block and batch details of the transaction.
   */
  async getTransactionFinality (hash) {
    const receipt = await this._provider.getTransactionReceipt(hash)
    const batchNumber = await this._zkevm.getBatchNumberByBlock(receipt.blockNumber)
    const batch = await this._zkevm.getBatch(batchNumber)

    return { hash, blockNumber: receipt.blockNumber, batch }
  }

  /**
   * Resolves only once a transaction's batch has reached a requested finality.
   *
   * @param {string} hash - The l2 transaction to follow.
   * @param {OnChainFinality} [target='verified'] - The finality stage to wait for.
   * @param {number} [pollMs] - The pause between finality checks (default: 30_000).
   * @param {number} [maxPolls] - The number of checks after which the wait fails (default: 240).
   * @returns {Promise<OnChainBatchInfo>} The batch once it has reached the target stage.
   * @throws {BatchNotVerifiedError} If the batch is still behind the target after the last poll.
   */
  async waitForFinality (hash, target = 'verified', pollMs = 30_000, maxPolls = 240) {
    const order = ['trusted', 'virtual', 'verified']

    for (let i = 0; i < maxPolls; i++) {
      const { batch } = await this.getTransactionFinality(hash)
      if (order.indexOf(batch.finality) >= order.indexOf(target)) {
        return batch
      }
      await new Promise(resolve => setTimeout(resolve, pollMs))
    }

    const { batch } = await this.getTransactionFinality(hash)
    throw new BatchNotVerifiedError(batch.number)
  }

  /**
   * Checks an EIP-712 signature against the account address.
   *
   * @param {TypedDataPayload} typedData - The document that was signed.
   * @param {string} signature - The 65-byte ecdsa signature in hex.
   * @returns {Promise<boolean>} True if the signature recovers to this account.
   */
  async verifyTypedData (typedData, signature) {
    const signer = verifyTypedData(typedData.domain, typedData.types, typedData.message, signature)
    return signer.toLowerCase() === (await this.getAddress()).toLowerCase()
  }
}
