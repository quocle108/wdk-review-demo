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

/**
 * The error object a near node puts in a failed json-rpc response.
 *
 * @typedef {object} NearRpcErrorBody
 * @property {string} name - The broad category of the failure, e.g. `HANDLER_ERROR`.
 * @property {string} message - The human readable explanation sent by the node.
 * @property {number} code - The json-rpc error code.
 */

/**
 * The amounts compared when a balance check fails.
 *
 * @typedef {Object} BalanceShortfall
 * @property {bigint} available - The yoctonear the account can spend.
 * @property {bigint} required - The yoctonear the operation needs.
 */

/**
 * The base class of every error thrown by the near wallet module.
 * @extends Error
 */
export class NearWalletError extends Error {
  /**
   * Creates a near wallet error.
   *
   * @param {string} message - The explanation shown to the caller.
   */
  constructor (message) {
    super(message)

    this.name = this.constructor.name
  }
}

/**
 * Thrown when a node response carries a json-rpc error object instead of a result.
 */
export class RpcRequestError extends NearWalletError {
  /**
   * Creates an rpc request error.
   *
   * @param {string} method - The rpc method that failed.
   * @param {NearRpcErrorBody} body - The error object returned by the node.
   */
  constructor (method, body) {
    super(`The rpc method '${method}' failed: ${body.message}`)

    /**
     * The error object returned by the node, kept for callers that need the exact code.
     *
     * @type {{ name: string, message: string, code: number }}
     */
    this.body = body
  }
}

/**
 * A request that the rpc node left unanswered past the timeout.
 */
export class RpcTimeoutError extends NearWalletError {
  /**
   * Creates an rpc timeout error.
   *
   * @param {string} method: The rpc method that timed out.
   */
  constructor (method) {
    super(`The rpc method '${method}' timed out.`)
  }
}

/**
 * An account id that has never been created on chain.
 */
export class AccountNotFoundError extends NearWalletError {
  /**
   * Creates an account-not-found error.
   *
   * @param {string} accountId - The account's id.
   */
  constructor (accountId) {
    super(`The account '${accountId}' does not exist.`)
  }
}

/**
 * An access key that is not registered on the account it was looked up on.
 */
export class AccessKeyNotFoundError extends NearWalletError {
  /**
   * Creates an access-key-not-found error.
   *
   * @param {string} accountId - The account's id.
   * @param {string} publicKey - The key that was not registered on it.
   */
  constructor (accountId, publicKey) {
    super(`The key '${publicKey}' is not registered on '${accountId}'.`)
  }
}

/**
 * An access key whose permission field has a shape the wallet doesn't recognise.
 */
export class InvalidAccessKeyError extends NearWalletError {
  /**
   * Creates an invalid-access-key error.
   *
   * @param {string} publicKey The key with the unreadable permission.
   */
  constructor (publicKey) {
    super(`The permission of key '${publicKey}' could not be parsed.`)
  }
}

/**
 * A liquid balance that cannot pay for the deposit and fee of a transaction.
 */
export class InsufficientBalanceError extends NearWalletError {
  /**
   * Creates an insufficient-balance error.
   *
   * @param {bigint} available - The available.
   * @param {bigint} required - The yoctonear the transaction needs.
   */
  constructor (available, required) {
    super(`The account holds ${available} yoctonear but ${required} are needed.`)

    /**
     * The amounts that were compared.
     *
     * @type {BalanceShortfall}
     */
    this.shortfall = { available, required }
  }
}

/**
 * Thrown when a gas fee is larger than the configured maximum.
 */
export class FeeLimitExceededError extends NearWalletError {
  /**
   * Creates a fee-limit error.
   *
   * @param {bigint} fee - The estimated fee.
   * @param {bigint} limit - The configured maximum fee.
   */
  constructor (fee, limit) {
    super(`The fee ${fee} is higher than the limit ${limit}.`)
  }
}

/**
 * The use of a signing method on an account whose key pair was already disposed. See [Safe docs](https://docs.safe.global/sdk/protocol-kit).
 */
export class KeyPairDisposedError extends NearWalletError {
  /**
   * Creates a disposed-key error.
   */
  constructor () {
    super('The key pair of this account has been disposed.')
  }
}

/**
 * Raised when an account holds no storage deposit with the token contract.
 */
export class StorageNotRegisteredError extends NearWalletError {
  /**
   * Creates a storage-not-registered error.
   *
   * @param {string} contractId - The token contract.
   * @param {string} accountId - The account that is not registered with it.
   */
  constructor (contractId, accountId) {
    super(`The account '${accountId}' has no storage deposit on '${contractId}'.`)
  }
}

/**
 * Thrown when a contract does not expose fungible token metadata.
 */
export class UnknownTokenError extends NearWalletError {
  /**
   * Creates an unknown-token error.
   *
   * @param {string} contractId - The contract that could not be described.
   */
  constructor (contractId) {
    super(`The contract '${contractId}' does not implement ft_metadata.`)
  }
}

/**
 * Thrown if a staking pool is outside the current validator set.
 */
export class ValidatorNotActiveError extends NearWalletError {
  /**
   * Creates a validator-not-active error.
   *
   * @param {string} poolId - The staking pool that is not validating.
   */
  constructor (poolId) {
    super(`The pool '${poolId}' is not in the current validator set.`)
  }
}

/**
 * Thrown when a string breaks the near account id rules.
 */
export class InvalidAccountIdError extends NearWalletError {
  /**
   * Creates an invalid-account-id error.
   *
   * @param {string} accountId - The string that failed validation.
   */
  constructor (accountId) {
    super(`'${accountId}' is not a valid near account id.`)
  }
}
