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

import { StorageNotRegisteredError } from '../errors.js'

/** @typedef {import('../providers/rpc-client.js').default} NearRpcClient */

/**
 * The storage bounds a fungible token contract publishes through `storage_balance_bounds`.
 *
 * @typedef {Object} StorageBalanceBounds
 * @property {bigint} min - The deposit needed to register an account with the contract.
 * @property {bigint | undefined} max - The largest deposit the contract accepts, or undefined when unbounded.
 */

/**
 * The storage balance an account holds with a contract (nep-145).
 *
 * @typedef {Object} StorageBalance
 * @property {bigint} total - The yoctonear deposited for storage.
 * @property {bigint} available - The part of the deposit not yet used by state.
 */

/**
 * The deposit a caller must attach before a token transfer can succeed.
 *
 * @typedef {Object} StorageRequirement
 * @property {string} contractId - The token contract the deposit is made to.
 * @property {string} accountId - The account that will be registered.
 * @property {bigint} deposit - The yoctonear to attach to `storage_deposit`, or 0n when already registered.
 */

/**
 * Gas settings for the `storage_deposit` call.
 *
 * @typedef {Object} StorageDepositGas
 * @property {bigint} prepaid - The gas attached to the call.
 * @property {boolean} registrationOnly - Whether to ask the contract to refund anything above the minimum.
 */

/**
 * The gas profile used for every `storage_deposit` call built by this module.
 *
 * @type {StorageDepositGas}
 */
const STORAGE_DEPOSIT_GAS = { prepaid: 30_000_000_000_000n, registrationOnly: true }

export default class StorageDepositPlanner {
  /**
   * Creates a planner that works out storage deposits for one token contract.
   *
   * @param {NearRpcClient} client - The rpc client used to view the contract.
   * @param {string} contractId - The nep-141 token contract.
   */
  constructor (client, contractId) {
    /**
     * The client used for view calls.
     *
     * @protected
     * @type {NearRpcClient}
     */
    this._client = client

    /**
     * The token contract the planner targets.
     *
     * @protected
     * @type {string}
     */
    this._contractId = contractId

    /**
     * The deposit bounds of the contract, which are read once and then kept.
     *
     * @protected
     * @type {StorageBalanceBounds | undefined}
     */
    this._bounds = undefined

    /**
     * The storage balances already looked up, keyed by account id.
     *
     * @protected
     * @type {Map<string, StorageBalance>}
     */
    this._balances = new Map()

    /**
     * The gas profile used when building deposit actions.
     *
     * @protected
     * @type {StorageDepositGas}
     */
    this._gas = STORAGE_DEPOSIT_GAS

    /**
     * The requirement computed by the last call to `plan`.
     *
     * @protected
     * @type {StorageRequirement | undefined}
     */
    this._lastRequirement = undefined
  }

  /**
   * Returns the storage deposit bounds of the contract.
   *
   * @returns {Promise<StorageBalanceBounds>} The minimum and maximum deposit the contract accepts.
   */
  async getBounds () {
    if (!this._bounds) {
      const raw = await this._view('storage_balance_bounds', {})

      this._bounds = { min: BigInt(raw.min), max: raw.max ? BigInt(raw.max) : undefined }
    }

    return this._bounds
  }

  /**
   * Returns the storage balance an account holds with the contract.
   *
   * @param {string} accountId - The account to look up.
   * @returns {Promise<StorageBalance>} The total and unused deposit of the account.
   * @throws {StorageNotRegisteredError} If the account has never registered with the contract.
   */
  async getBalanceOf (accountId) {
    if (!this._balances.has(accountId)) {
      const raw = await this._view('storage_balance_of', { account_id: accountId })

      if (!raw) {
        throw new StorageNotRegisteredError(this._contractId, accountId)
      }

      this._balances.set(accountId, { total: BigInt(raw.total), available: BigInt(raw.available) })
    }

    return this._balances.get(accountId)
  }

  /**
   * Works out whether a receiver needs a storage deposit before a transfer.
   *
   * @param {string} accountId - The receiver of the upcoming token transfer.
   * @returns {Promise<StorageRequirement>} The deposit to attach, which is zero for registered accounts.
   */
  async plan (accountId) {
    let deposit = 0n

    try {
      await this.getBalanceOf(accountId)
    } catch (error) {
      if (!(error instanceof StorageNotRegisteredError)) {
        throw error
      }

      deposit = (await this.getBounds()).min
    }

    this._lastRequirement = { contractId: this._contractId, accountId, deposit }

    return this._lastRequirement
  }

  /**
   * Calls a view method of the token contract.
   *
   * @protected
   * @param {string} methodName - The view method to call.
   * @param {Record<string, unknown>} args - The json arguments of the method.
   * @returns {Promise<any>} The decoded json result of the view call.
   */
  async _view (methodName, args) {
    const result = await this._client.query({
      request_type: 'call_function',
      finality: 'final',
      account_id: this._contractId,
      method_name: methodName,
      args_base64: Buffer.from(JSON.stringify(args)).toString('base64')
    })

    return JSON.parse(Buffer.from(result.result).toString())
  }
}
