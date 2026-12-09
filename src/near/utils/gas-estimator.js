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

import { FeeLimitExceededError } from '../errors.js'

/** @typedef {import('../providers/rpc-client.js').default} NearRpcClient */

/**
 * The fixed costs of the basic near actions, taken from the runtime configuration.
 *
 * @typedef {Object} ActionCostTable
 * @property {bigint} transfer - The gas burned by a plain transfer action.
 * @property {bigint} createAccount - The gas burned when an action creates a new account.
 * @property {bigint} addKey - The gas burned when an action registers a full-access key.
 * @property {bigint} functionCallBase - The fixed gas of a function call before execution.
 */

/**
 * A gas estimate broken into its parts.
 *
 * @typedef {Object} GasEstimate
 * @property {bigint} gas - The total gas the transaction is expected to burn.
 * @property {bigint} gasPrice - The gas price the estimate was made with.
 * @property {bigint} fee - The fee in yoctonear (gas multiplied by gas price).
 */

/**
 * The action costs used until the live runtime configuration has been read.
 *
 * @type {ActionCostTable}
 */
export const DEFAULT_ACTION_COSTS = {
  transfer: 446_250_000_000n,
  createAccount: 3_850_000_000_000n,
  addKey: 101_765_125_000n,
  functionCallBase: 2_319_861_500_000n
}

/**
 * The limits an estimator refuses to go past.
 *
 * @typedef {Object} GasCeiling
 * @property {bigint} maxGas - The most gas a single transaction may attach (300 tgas on mainnet).
 * @property {bigint} maxFee - The largest fee, in yoctonear, the estimator will return.
 */

export default class GasEstimator {
  /**
   * Creates a gas estimator bound to a node.
   *
   * @param {NearRpcClient} client - The rpc client used for runtime configuration and gas price queries.
   * @param {bigint} [maxFee] - The largest fee, in yoctonear, the estimator will return (default: 10_000_000_000_000_000_000_000n).
   */
  constructor (client, maxFee = 10_000_000_000_000_000_000_000n) {
    /**
     * The node the estimator reads prices from.
     *
     * @protected
     * @type {NearRpcClient}
     */
    this._client = client

    /**
     * The hard limits applied to every estimate.
     *
     * @protected
     * @type {GasCeiling}
     */
    this._ceiling = { maxGas: 300_000_000_000_000n, maxFee }

    /**
     * The action costs read from the runtime configuration of the node.
     *
     * @protected
     * @type {ActionCostTable | undefined}
     */
    this._costs = undefined

    /**
     * The gas price used for the last estimate, in yoctonear.
     *
     * @protected
     * @type {bigint | undefined}
     */
    this._gasPrice = undefined

    /**
     * The last estimate handed out, reused when the same transfer is quoted twice in a row.
     *
     * @protected
     * @type {GasEstimate | undefined}
     */
    this._lastEstimate = undefined
  }

  /**
   * Estimates the fee of a transfer of native near.
   *
   * @param {boolean} [createsAccount] - Whether the receiver is an implicit account that does not exist yet (default: false).
   * @returns {Promise<GasEstimate>} The gas, gas price and fee of the transfer.
   * @throws {FeeLimitExceededError} If the fee would be larger than the configured maximum.
   */
  async estimateTransfer (createsAccount = false) {
    const costs = await this._getCosts()
    const gas = costs.transfer + (createsAccount ? costs.createAccount + costs.addKey : 0n)

    return await this._price(gas)
  }

  /**
   * Estimates the fee of a contract call with the given prepaid gas.
   *
   * @param {bigint} prepaidGas - The gas attached to the function call.
   * @returns {Promise<GasEstimate>} The worst-case gas, gas price and fee of the call.
   * @throws {FeeLimitExceededError} If the fee would be larger than the configured maximum.
   */
  async estimateFunctionCall (prepaidGas) {
    const costs = await this._getCosts()
    const gas = costs.functionCallBase + prepaidGas

    return await this._price(gas > this._ceiling.maxGas ? this._ceiling.maxGas : gas)
  }

  /**
   * Loads the action costs from the node the first time they are needed.
   *
   * @protected
   * @returns {Promise<ActionCostTable>} The gas cost of each basic action.
   */
  async _getCosts () {
    if (!this._costs) {
      try {
        const config = await this._client.call('EXPERIMENTAL_protocol_config', { finality: 'final' })
        const fees = config.runtime_config.transaction_costs.action_creation_config

        this._costs = {
          transfer: BigInt(fees.transfer_cost.execution),
          createAccount: BigInt(fees.create_account_cost.execution),
          addKey: BigInt(fees.add_key_cost.full_access_cost.execution),
          functionCallBase: BigInt(fees.function_call_cost.execution)
        }
      } catch {
        this._costs = DEFAULT_ACTION_COSTS
      }
    }

    return this._costs
  }

  /** @private */
  async _price (gas) {
    const { gas_price: gasPrice } = await this._client.call('gas_price', [null])

    this._gasPrice = BigInt(gasPrice)

    const fee = gas * this._gasPrice

    if (fee > this._ceiling.maxFee) {
      throw new FeeLimitExceededError(fee, this._ceiling.maxFee)
    }

    this._lastEstimate = { gas, gasPrice: this._gasPrice, fee }

    return this._lastEstimate
  }
}
