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

/**
 * A json-rpc error that an erc-4337 bundler returned for a request.
 */
export class BundlerError extends Error {
  /**
   * Create an error returned by an erc-4337 bundler.
   *
   * @param {string} message - The reason the bundler gave.
   * @param {number} [code] - The json-rpc error code, such as -32500 for a validation revert (default: -32603).
   */
  constructor (message, code = -32603) {
    super(message)

    this.name = 'BundlerError'

    /**
     * The json-rpc error code of the bundler response.
     *
     * @type {number}
     */
    this.code = code
  }
}

/**
 * A user operation that stayed in the bundler mempool past the wait timeout.
 */
export class UserOperationTimeoutError extends Error {
  /**
   * Create an error for a user operation that was not mined in time.
   *
   * @param {string} userOpHash - The hash of the operation that is still pending.
   */
  constructor (userOpHash) {
    super(`User operation ${userOpHash} was not included before the timeout.`)

    this.name = 'UserOperationTimeoutError'
  }
}

/**
 * A batch whose validity proof has not yet been accepted on l1.
 */
export class BatchNotVerifiedError extends Error {
  /**
   * Create an error for an action that needs a batch proven on l1.
   *
   * @param {number} batchNumber - The batch that has not been verified yet.
   */
  constructor (batchNumber) {
    super(`Batch ${batchNumber} has not been verified on l1.`)

    this.name = 'BatchNotVerifiedError'
  }
}

/**
 * An agglayer network that the bridge cannot route a deposit to.
 */
export class UnsupportedNetworkError extends Error {
  /**
   * Create an error for an agglayer network the wallet does not know.
   *
   * @param {number} networkId - The unknown agglayer network id.
   */
  constructor (networkId) {
    super(`Agglayer network ${networkId} is not supported.`)

    this.name = 'UnsupportedNetworkError'
  }
}

/**
 * A transaction fee that is above the configured transfer max fee.
 */
export class FeeLimitExceededError extends Error {
  /**
   * Create an error for a transaction whose fee exceeds the configured limit.
   *
   * @param {bigint} fee - The fee the transaction would cost.
   * @param {bigint} limit - The configured transfer max fee.
   */
  constructor (fee, limit) {
    super(`The fee ${fee} exceeds the limit of ${limit}.`)

    this.name = 'FeeLimitExceededError'
  }
}
