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

import NearRpcClient from './providers/rpc-client.js'
import { AccountNotFoundError } from './errors.js'

/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet').TransferOptions} TransferOptions */
/** @typedef {import('./providers/rpc-client.js').NearRpcConfig} NearRpcConfig */

/**
 * The on-chain view of a near account, as returned by the `view_account` rpc query.
 *
 * @typedef {Object} NearAccountView
 * @property {bigint} amount - The liquid balance of the account, in yoctonear.
 * @property {bigint} locked - The balance currently staked with a validator, in yoctonear.
 * @property {number} storageUsage - The number of bytes the account occupies in the state trie.
 * @property {string} codeHash - The base58 hash of the deployed contract, or the all-ones hash when no contract exists.
 */

/**
 * The protocol values that price storage on the near network.
 *
 * @typedef {Object} NearStorageParameters
 * @property {bigint} storageAmountPerByte - The yoctonear that must be held for every byte of state.
 * @property {number} protocolVersion - The protocol version the parameters were read from.
 */

/**
 * A summary of how much of the account balance can be moved right now.
 *
 * @typedef {Object} NearBalanceBreakdown
 * @property {bigint} total - The sum of the liquid and staked balances.
 * @property {bigint} reservedForStorage - The part of the liquid balance locked to pay for state.
 * @property {bigint} available - The liquid balance minus the storage reserve.
 */

/**
 * Which near network a watch-only account reads from and through which node.
 *
 * @typedef {Object} NearReadOnlyConfig
 * @property {string | NearRpcConfig} [provider] - The url of a near rpc node, or a full rpc client configuration.
 * @property {string} [networkId] - The identifier of the network the account lives on (default: 'mainnet').
 */

export default class WalletAccountReadOnlyNear extends WalletAccountReadOnly {
  /**
   * Creates a read-only handle on a near account.
   *
   * @param {string} accountId - The named or implicit near account id to inspect.
   * @param {NearReadOnlyConfig} [config] - The rpc and network settings for the account.
   */
  constructor (accountId, config = {}) {
    super(accountId, config)

    /**
     * The network and rpc settings the account was created with.
     *
     * @protected
     * @type {NearReadOnlyConfig}
     */
    this._config = config

    /**
     * The json-rpc client, built on first use from the provider setting.
     *
     * @protected
     * @type {NearRpcClient | undefined}
     */
    this._client = undefined

    /**
     * The most recent account view; refreshed whenever a balance is requested.
     *
     * @protected
     * @type {NearAccountView | undefined}
     */
    this._accountView = undefined

    /**
     * The storage pricing of the network, fetched once because it only changes with a protocol upgrade.
     *
     * @protected
     * @type {NearStorageParameters | undefined}
     */
    this._storageParameters = undefined

    /**
     * The block height at which the account view was last read.
     *
     * @protected
     * @type {number | undefined}
     */
    this._viewHeight = undefined
  }

  /**
   * Returns the liquid balance of the account in yoctonear.
   *
   * @returns {Promise<bigint>} The spendable amount held by the account, excluding staked funds.
   */
  async getBalance () {
    const view = await this._fetchAccountView()

    return view.amount
  }

  /**
   * Splits the account balance into staked, storage-reserved and freely movable parts.
   *
   * @returns {Promise<NearBalanceBreakdown>} The balance split by how it can be used.
   */
  async getBalanceBreakdown () {
    const view = await this._fetchAccountView()
    const params = await this._getStorageParameters()
    const reservedForStorage = BigInt(view.storageUsage) * params.storageAmountPerByte
    const available = view.amount > reservedForStorage ? view.amount - reservedForStorage : 0n

    return { total: view.amount + view.locked, reservedForStorage, available }
  }

  /**
   * Returns the rpc client, creating it when it is first needed.
   *
   * @protected
   * @returns {NearRpcClient} The client used for every query made by this account.
   */
  _getClient () {
    if (!this._client) {
      this._client = new NearRpcClient(this._config.provider)
    }

    return this._client
  }

  /**
   * Queries the chain for the current state of the account.
   *
   * @protected
   * @returns {Promise<NearAccountView>} The freshly loaded account view.
   * @throws {AccountNotFoundError} If the account id has never been created on chain.
   */
  async _fetchAccountView () {
    const address = await this.getAddress()
    const result = await this._getClient().query({ request_type: 'view_account', finality: 'final', account_id: address })

    if (!result) {
      throw new AccountNotFoundError(address)
    }

    this._viewHeight = result.block_height
    this._accountView = {
      amount: BigInt(result.amount),
      locked: BigInt(result.locked),
      storageUsage: result.storage_usage,
      codeHash: result.code_hash
    }

    return this._accountView
  }

  /**
   * Loads the storage price of the network once and keeps it for later calls.
   *
   * @protected
   * @returns {Promise<NearStorageParameters>} The per-byte storage cost and the protocol version it applies to.
   */
  async _getStorageParameters () {
    if (!this._storageParameters) {
      const config = await this._getClient().call('EXPERIMENTAL_protocol_config', { finality: 'final' })

      this._storageParameters = {
        storageAmountPerByte: BigInt(config.runtime_config.storage_amount_per_byte),
        protocolVersion: config.protocol_version
      }
    }

    return this._storageParameters
  }
}
