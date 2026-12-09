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

import { RpcProvider, num, typedData as snTypedData } from 'starknet'

import { StarknetRpcError, UnknownClassHashError } from './errors.js'

/** @typedef {import('starknet').TypedData} TypedData */
/** @typedef {import('starknet').Call} StarknetCall */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('./types.js').StarknetWalletConfig} StarknetWalletConfig */

/**
 * The on-chain state of a starknet account contract.
 *
 * @typedef {Object} OnChainAccountState
 * @property {string} classHash - The class hash the account contract is currently declared with.
 * @property {bigint} nonce - The next nonce expected by the account's __validate__ entrypoint.
 * @property {boolean} deployed - True once the account contract exists at its counterfactual address.
 */

/**
 * An erc-20 balance read from a starknet account at the latest block.
 *
 * @typedef {Object} CachedStarknetTokenBalance
 * @property {string} token - The address of the erc-20 contract that was queried.
 * @property {bigint} amount - The balance, expressed in the token's smallest unit.
 */

/**
 * A single entry of an account's transfer history.
 *
 * @typedef {Object} StarknetTransferRecord
 * @property {string} transactionHash - The hash of the invoke transaction that emitted the Transfer event.
 * @property {string} from - The sender of the tokens.
 * @property {string} to - The receiver of the tokens.
 * @property {bigint} value - The amount moved by the transfer.
 * @property {number} blockNumber - The block in which the transfer was included.
 */

export default class WalletAccountReadOnlyStarknet extends WalletAccountReadOnly {
  /**
   * Creates a read-only view of a starknet account that can query state but never sign.
   *
   * @param {string} address - The account contract's address, as a felt in hex form.
   * @param {StarknetWalletConfig | undefined} config - The provider and fee token settings of the wallet.
   */
  constructor (address, config = {}) {
    super(address)

    /**
     * The wallet configuration this account was built with.
     *
     * @protected
     * @type {StarknetWalletConfig}
     */
    this._config = config

    /** @private */

    this._rpc = config.provider ? new RpcProvider({ nodeUrl: config.provider }) : undefined
  }

  /**
   * Returns the account's balance in the configured fee token.
   *
   * @param {string} [blockIdentifier] - The block tag or number at which the balance is read (default: 'latest').
   * @returns {Promise<bigint>} The fee token balance held by the account contract, in fri or wei.
   */
  async getBalance (blockIdentifier = 'latest') {
    return this.getTokenBalance(this._config.feeTokenAddress, blockIdentifier)
  }

  /**
   * Reads the erc-20 balance of the account for an arbitrary token.
   *
   * @param {string} tokenAddress - The address of the token contract to query.
   * @param {string} [blockIdentifier='pending'] - A block hash, number or tag to pin the read to.
   * @returns {Promise<bigint>} The raw token amount owned by this account.
   */
  async getTokenBalance (tokenAddress, blockIdentifier = 'pending') {
    const [low, high] = await this._rpc.callContract({
      contractAddress: tokenAddress,
      entrypoint: 'balanceOf',
      calldata: [await this.getAddress()]
    }, blockIdentifier)

    return num.toBigInt(low) + (num.toBigInt(high) << 128n)
  }

  /**
   * Reads the balances of several tokens with a single batch of rpc calls.
   *
   * @param {string[]} tokenAddresses - The erc-20 contracts whose balances are needed.
   * @param {number} [concurrency] - How many balance reads may be in flight at once (default: 4).
   * @returns {Promise<StarknetTokenBalance[]>} One entry per requested token, in the order given.
   */
  async getTokenBalances (tokenAddresses, concurrency = 4) {
    const results = []

    for (let i = 0; i < tokenAddresses.length; i += concurrency) {
      const slice = tokenAddresses.slice(i, i + concurrency)
      const amounts = await Promise.all(slice.map(token => this.getTokenBalance(token)))
      slice.forEach((token, j) => results.push({ token, amount: amounts[j] }))
    }

    return results
  }

  /**
   * Fetches the class hash, nonce and deployment status of the account contract.
   *
   * @param {boolean} [strict] - When set, a missing class hash raises instead of reporting an undeployed account (default: false).
   * @returns {Promise<{ classHash: string, nonce: bigint, deployed: boolean }>} A snapshot of the account contract as currently stored by the sequencer.
   * @throws {UnknownClassHashError} If strict mode is on and the contract has no class hash.
   */
  async getOnChainState (strict = false) {
    const address = await this.getAddress()

    try {
      const classHash = await this._rpc.getClassHashAt(address)
      const nonce = await this._rpc.getNonceForAddress(address)
      return { classHash, nonce: num.toBigInt(nonce), deployed: true }
    } catch (error) {
      if (strict) {
        throw new UnknownClassHashError(address)
      }
      return { classHash: '0x0', nonce: 0n, deployed: false }
    }
  }

  /**
   * Lists the most recent token transfers that touched this account.
   *
   * @param {string} tokenAddress - The token whose Transfer events are scanned.
   * @param {number} [limit] - The largest number of records that will be returned (default: 25).
   * @param {number} [fromBlock] - The first block included in the event scan (default: 0).
   * @returns {Promise<StarknetTransferRecord[]>} The matching transfers, newest first.
   */
  async getTransfers (tokenAddress, limit = 25, fromBlock = 0) {
    const address = await this.getAddress()
    const { events } = await this._rpc.getEvents({
      address: tokenAddress,
      from_block: { block_number: fromBlock },
      to_block: 'latest',
      keys: [[num.toHex(snTypedData.getSelectorFromName('Transfer'))]],
      chunk_size: limit
    })

    return events
      .filter(e => e.data[0] === address || e.data[1] === address)
      .slice(0, limit)
      .map(e => ({
        transactionHash: e.transaction_hash,
        from: e.data[0],
        to: e.data[1],
        value: num.toBigInt(e.data[2]),
        blockNumber: e.block_number
      }))
  }

  /**
   * Computes the message hash a signer would produce for a SNIP-12 payload.
   *
   * @param {import('starknet').TypedData} typedData - The structured SNIP-12 document to hash.
   * @returns {Promise<string>} The pedersen or poseidon hash that the account is expected to sign.
   */
  async hashTypedData (typedData) {
    return snTypedData.getMessageHash(typedData, await this.getAddress())
  }

  /**
   * Asks the account contract whether a signature over a typed document is valid.
   *
   * @param {TypedData} typedData - The SNIP-12 document that was supposedly signed.
   * @param {string[]} signature - The signature felts returned by the signer.
   * @returns {Promise<boolean>} True if is_valid_signature returned the VALID magic value.
   * @throws {StarknetRpcError} If the contract call itself fails.
   */
  async verifyTypedData (typedData, signature) {
    const hash = await this.hashTypedData(typedData)

    try {
      const [result] = await this._rpc.callContract({
        contractAddress: await this.getAddress(),
        entrypoint: 'is_valid_signature',
        calldata: [hash, signature.length, ...signature]
      })
      return result === '0x56414c4944'
    } catch (error) {
      throw new StarknetRpcError(error.message)
    }
  }

  /**
   * Waits until a transaction reaches the accepted-on-l2 status.
   *
   * @param {string} hash - The transaction hash to follow.
   * @param {number | undefined} pollInterval - The delay, in milliseconds, between two status checks (default: 2_500).
   * @returns {Promise<TransactionResult>} The hash and the actual fee charged once the transaction is accepted.
   */
  async waitForTransaction (hash, pollInterval = 2_500) {
    const receipt = await this._rpc.waitForTransaction(hash, { retryInterval: pollInterval })
    return { hash, fee: num.toBigInt(receipt.actual_fee.amount) }
  }
}
