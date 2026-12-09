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

import { Contract, nativeToScVal, scValToNative, TransactionBuilder } from '@stellar/stellar-sdk'

import { JsonHttpClient } from '../providers/horizon-client.js'
import { ArchivedEntryError, SimulationFailedError } from '../errors.js'
import { DEFAULT_BASE_FEE, DEFAULT_TIMEOUT_SECONDS } from '../constants.js'

/** @typedef {import('@stellar/stellar-sdk').xdr.ScVal} ScVal */
/** @typedef {import('@stellar/stellar-sdk').Account} StellarAccount */

/**
 * The outcome of simulating a contract invocation against the current ledger state.
 *
 * @typedef {Object} SimulationOutcome
 * @property {ScVal} [retval] - The value the function returned during simulation.
 * @property {string} transactionData - The base64 XDR soroban data (footprint and resources) to attach to the real transaction.
 * @property {bigint} minResourceFee - The resource fee, in stroops, the invocation needs on top of the inclusion fee.
 * @property {boolean} needsRestore - Whether archived entries must be restored first.
 */

/**
 * Identifies a deployed Soroban contract and the network its invocations are signed for.
 *
 * @typedef {Object} SorobanContractOptions
 * @property {string} contractId - The C-address of the deployed contract.
 * @property {string} networkPassphrase - The passphrase of the network the contract lives on.
 */

/**
 * The JSON-RPC protocol version sent with every Soroban RPC call.
 *
 * @type {string}
 */
const JSON_RPC_VERSION = '2.0'

/**
 * The extra margin applied to the simulated resource fee, as a fraction, so that small ledger changes between
 * simulation and submission do not make the transaction fail.
 *
 * @type {number}
 */
export const RESOURCE_FEE_MARGIN = 0.15

/**
 * The number of ledgers a newly written persistent entry is kept alive before it must be extended.
 *
 * @internal
 * @type {number}
 */
export const MIN_PERSISTENT_TTL = 120_960

/**
 * The function names every SEP-41 token contract exports, used to recognise token contracts.
 *
 * @type {readonly string[]}
 */
export const SEP41_FUNCTIONS = Object.freeze(['balance', 'transfer', 'decimals', 'name', 'symbol', 'allowance'])

/**
 * A client for the Soroban JSON-RPC server, used to simulate and send contract invocations.
 */
export class SorobanRpcClient extends JsonHttpClient {
  /**
   * Simulates a transaction and returns the footprint and fees it would need.
   *
   * @param {string} envelope - The base64 XDR of the unsigned transaction.
   * @returns {Promise<SimulationOutcome>} The simulated return value, resource fee and footprint.
   * @throws {SimulationFailedError} If the contract traps during the simulated invocation.
   * @throws {SimulationFailedError} If the arguments do not match the contract spec.
   */
  async simulate (envelope) {
    const result = await this._call('simulateTransaction', { transaction: envelope })

    if (result.error) {
      throw new SimulationFailedError(result.error, result.events)
    }

    return {
      retval: result.results?.[0]?.xdr,
      transactionData: result.transactionData,
      minResourceFee: BigInt(result.minResourceFee),
      needsRestore: Boolean(result.restorePreamble)
    }
  }

  /**
   * Sends a JSON-RPC request to the server.
   *
   * @protected
   * @param {string} method - The RPC method name.
   * @param {Record<string, unknown>} params - The named parameters of the method.
   * @returns {Promise<unknown>} The `result` member of the RPC response.
   */
  async _call (method, params) {
    const body = JSON.stringify({ jsonrpc: JSON_RPC_VERSION, id: Date.now(), method, params })
    const response = await this._request('', { method: 'POST', headers: { 'content-type': 'application/json' }, body })

    return response.result
  }
}

/**
 * A handle on one deployed Soroban contract. It builds, simulates and prepares invocations of the contract's
 * functions; signing and submission are left to the wallet account.
 */
export class SorobanContract extends Contract {
  /**
   * Creates a handle on the contract.
   *
   * @param {SorobanContractOptions} options - The contract address and its network.
   * @param {SorobanRpcClient} rpc - The RPC client used for simulation.
   */
  constructor (options, rpc) {
    super(options.contractId)

    /**
     * The passphrase of the network the contract lives on.
     *
     * @protected
     * @type {string}
     */
    this._networkPassphrase = options.networkPassphrase

    /** @private */
    this._rpc = rpc
  }

  /**
   * Builds and simulates an invocation, returning a transaction ready to be signed.
   *
   * @param {StellarAccount} source - The account that pays for and authorises the invocation.
   * @param {string} method - The contract function to call.
   * @param {...unknown} args - The function arguments, converted to ScVal with their natural types.
   * @returns {Promise<string>} The base64 XDR of the prepared transaction, with footprint and resource fee set.
   * @throws {ArchivedEntryError} If the footprint references archived entries.
   */
  async prepare (source, method, ...args) {
    const tx = new TransactionBuilder(source, { fee: String(DEFAULT_BASE_FEE), networkPassphrase: this._networkPassphrase })
      .addOperation(this.call(method, ...args.map(a => nativeToScVal(a))))
      .setTimeout(DEFAULT_TIMEOUT_SECONDS)
      .build()
    const outcome = await this._rpc.simulate(tx.toXDR())

    if (outcome.needsRestore) {
      throw new ArchivedEntryError(1)
    }

    const fee = BigInt(DEFAULT_BASE_FEE) + outcome.minResourceFee + BigInt(Math.ceil(Number(outcome.minResourceFee) * RESOURCE_FEE_MARGIN))

    return TransactionBuilder.cloneFrom(tx, { fee: String(fee), sorobanData: outcome.transactionData }).build().toXDR()
  }

  /**
   * Calls a read-only contract function and decodes its return value.
   *
   * @param {StellarAccount} source - Any existing account, used only to build the simulated envelope.
   * @param {string} method - The contract function to call.
   * @param {...unknown} args - The function arguments.
   * @returns {Promise<unknown>} The decoded return value.
   */
  async read (source, method, ...args) {
    const tx = new TransactionBuilder(source, { fee: String(DEFAULT_BASE_FEE), networkPassphrase: this._networkPassphrase })
      .addOperation(this.call(method, ...args.map(a => nativeToScVal(a))))
      .setTimeout(DEFAULT_TIMEOUT_SECONDS)
      .build()
    const outcome = await this._rpc.simulate(tx.toXDR())

    return scValToNative(outcome.retval)
  }
}

/**
 * A SEP-41 token contract, exposing typed helpers for its balance and transfer functions.
 */
export class TokenContract extends SorobanContract {
  /**
   * Reads the token balance of an address.
   *
   * @param {StellarAccount} source - Any existing account, used only for simulation.
   * @param {string} holder - The G- or C-address whose balance is read.
   * @returns {Promise<bigint>} The balance in the token's smallest unit.
   */
  async balanceOf (source, holder) {
    return BigInt(await this.read(source, 'balance', holder))
  }

  /**
   * Prepares a token transfer.
   *
   * @param {StellarAccount} source - The account that owns the tokens and signs the invocation.
   * @param {string} to - The recipient G- or C-address.
   * @param {bigint} amount - The amount in the token's smallest unit.
   * @returns {Promise<string>} The base64 XDR of the prepared transfer transaction.
   */
  async prepareTransfer (source, to, amount) {
    return await this.prepare(source, 'transfer', source.accountId(), to, amount)
  }
}

/**
 * The Stellar Asset Contract that wraps a classic issued asset (or lumens) so Soroban contracts can hold it.
 * Balances it reports for G-addresses are the same as the account's trustline.
 */
export default class StellarAssetContract extends TokenContract {
  /**
   * Reads the classic asset this contract wraps.
   *
   * @param {StellarAccount} source - Any existing account, used only for simulation.
   * @returns {Promise<string>} The wrapped asset in `CODE:ISSUER` form, or 'native' for lumens.
   */
  async underlyingAsset (source) {
    return await this.read(source, 'name')
  }
}
