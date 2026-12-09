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
 * The amounts compared by a failed coin selection.
 *
 * @typedef {Object} InternalFundsGap
 * @property {bigint} available - The lovelace the wallet could spend.
 * @property {bigint} required - The lovelace the transaction needed.
 */

/**
 * The http details of a failed provider request.
 *
 * @typedef {Object} ProviderFailure
 * @property {string} path - The endpoint that was called.
 * @property {number} status - The http status code returned.
 */

/**
 * The base class of the errors thrown by the cardano wallet module.
 * @extends Error
 */
export class CardanoWalletError extends Error {
  /**
   * Creates a cardano wallet error.
   *
   * @param {string} message - The explanation shown to the caller.
   */
  constructor (message) {
    super(message)

    this.name = this.constructor.name
  }
}

/**
 * A provider response that carries an unexpected http status.
 * @extends {CardanoWalletError}
 */
export class ProviderRequestError extends CardanoWalletError {
  /**
   * Creates a provider request error.
   *
   * @param {string} path - The endpoint that failed.
   * @param {number} status - The http status code.
   */
  constructor (path, status) {
    super(`The provider request to '${path}' failed with status ${status}.`)

    /**
     * The endpoint and status of the failed request.
     *
     * @type {Object}
     */
    this.failure = { path, status }
  }
}

/**
 * A blockfrost project that has used up its request quota for the current period.
 */
export class ProviderRateLimitError extends CardanoWalletError {
  /**
   * Creates a rate limit error.
   *
   * @param {string} path
   */
  constructor (path) {
    super(`The provider refused '${path}' because the rate limit was reached.`)
  }
}

/**
 * An address that the provider has never seen on chain.
 */
export class AddressNotFoundError extends CardanoWalletError {
  /**
   * Creates an address-not-found error.
   *
   * @param {string} address - The address that has no history, see https://ethereum.org/en/developers/docs/apis/json-rpc/.
   */
  constructor (address) {
    super(`The address '${address}' has no on-chain history.`)
  }
}

/**
 * A set of unspent outputs whose combined value cannot fund the requested transaction.
 */
export class InsufficientFundsError extends CardanoWalletError {
  /**
   * Creates an insufficient-funds error.
   *
   * @param {bigint} available - The lovelace the wallet could spend.
   * @param {bigint} required The lovelace the transaction needed.
   */
  constructor (available, required) {
    super(`Only ${available} lovelace are available but ${required} are required.`)

    /**
     * The amounts that were compared.
     *
     * @type {FundsGap}
     */
    this.gap = { available, required }
  }
}

/**
 * Thrown if a transaction fee is higher than the configured ceiling.
 */
export class FeeLimitExceededError extends CardanoWalletError {
  /**
   * Creates a fee-limit error.
   *
   * @param {bigint} fee - The fee of the transaction.
   * @param {bigint} limit - The configured ceiling.
   */
  constructor (fee, limit) {
    super(`The fee of ${fee} lovelace exceeds the ceiling of ${limit}.`)
  }
}

/**
 * The use of an account whose signing keys were already wiped from memory.
 * @extends CardanoWalletError
 */
export class KeyMaterialDisposedError extends CardanoWalletError {
  /**
   * Creates a disposed-keys error.
   */
  constructor () {
    super('The keys of this account have been disposed.')
  }
}

/**
 * Raised when a stake pool has retired or was never registered.
 */
export class StakePoolRetiredError extends CardanoWalletError {
  /**
   * Creates a retired-pool error.
   *
   * @param {string} poolId - The bech32 id of the pool.
   */
  constructor (poolId) {
    super(`The stake pool '${poolId}' is retired or unknown.`)
  }
}

/**
 * A native asset unit that no minting policy has ever produced.
 * @extends {CardanoWalletError}
 */
export class AssetNotFoundError extends CardanoWalletError {
  /**
   * Creates an asset-not-found error.
   *
   * @param {string} unit - The asset unit that was looked up.
   */
  constructor (unit) {
    super(`No native asset with unit '${unit}' exists.`)
  }
}

/**
 * Thrown when a submitted transaction reached its ttl slot without being included in a block.
 */
export class TransactionExpiredError extends CardanoWalletError {
  /**
   * Creates a transaction-expired error.
   *
   * @param {string} txHash - The transaction that expired.
   * @param {number} ttl - The last slot at which it could have been included.
   */
  constructor (txHash, ttl) {
    super(`The transaction '${txHash}' was not included before slot ${ttl}.`)
  }
}
