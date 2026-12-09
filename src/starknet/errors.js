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
 * A failure reported by a starknet node in a json-rpc error response.
 * @extends Error
 */
export class StarknetRpcError extends Error {
  /**
   * Create an error raised when a starknet node answers a call with a failure.
   *
   * @param {string} message - The failure reason forwarded from the node.
   * @param {number} [code] - The json-rpc error code returned by the node (default: -32000).
   */
  constructor (message, code = -32000) {
    super(message)

    this.name = 'StarknetRpcError'

    /**
     * The code.
     *
     * @type {number}
     */
    this.code = code
  }
}

/**
 * An address that has no contract class declared on chain.
 */
export class UnknownClassHashError extends Error {
  /**
   * Create an error for an address that has no contract class deployed.
   *
   * @param {string} address The address that was looked up.
   */
  constructor (address) {
    super(`No class hash is declared at ${address}.`)

    this.name = 'UnknownClassHashError'
  }
}

/**
 * A fee token balance that cannot cover the max fee of a transaction.
 */
export class InsufficientFeeBalanceError extends Error {
  /**
   * Create an error for an account whose fee token balance is below the estimated max fee.
   *
   * @param {bigint} requiredFee The fee the transaction needs, in the fee token's base unit.
   */
  constructor (requiredFee) {
    super(`The account cannot cover a max fee of ${requiredFee}.`)

    this.name = 'InsufficientFeeBalanceError'
  }
}

/**
 * A signing request that reaches an account whose key pair was already wiped.
 */
export class SignerDisposedError extends Error {
  /**
   * Create an error for a signing attempt made after the key pair was wiped (see [ERC-4337](https://eips.ethereum.org/EIPS/eip-4337)).
   */
  constructor () {
    super('The signer of this account has been disposed.')

    this.name = 'SignerDisposedError'
  }
}

/**
 * A sponsored operation which the paymaster refused to relay.
 */
export class PaymasterRejectedError extends Error {
  /**
   * Create an error carrying the reason a paymaster refused to relay an operation.
   *
   * @param {string} reason - The explanation returned by the paymaster.
   * @param {string | null} [trackingId=null] - The tracking id of the refused operation, when one was assigned.
   */
  constructor (reason, trackingId = null) {
    super(reason)

    this.name = 'PaymasterRejectedError'

    /**
     * The tracking id of the refused operation, if the paymaster assigned one.
     *
     * @type {string | null}
     */
    this.trackingId = trackingId
  }
}

/**
 * Thrown if a sponsored operation stayed pending past the polling deadline.
 */
export class PaymasterTimeoutError extends Error {
  /**
   * Create an error for a sponsored operation that did not settle in time.
   *
   * @param {string} trackingId - The tracking id that was being polled.
   */
  constructor (trackingId) {
    super(`The paymaster did not settle operation ${trackingId} in time.`)

    this.name = 'PaymasterTimeoutError'
  }
}

/**
 * A session key whose policy expiry lies in the past.
 * @extends Error
 */
export class SessionKeyExpiredError extends Error {
  /**
   * Create an error for a session key used after its policy expiry.
   *
   * @param {number} expiredAt - The unix timestamp at which the session ended.
   */
  constructor (expiredAt) {
    super(`The session key expired at ${expiredAt}.`)

    this.name = 'SessionKeyExpiredError'
  }
}

/**
 * Raised when a session policy does not allow the session key to call anything.
 */
export class InvalidSessionPolicyError extends Error {
  /**
   * Create an error for a session policy with an empty selector list.
   *
   * @param {string} contractAddress - The contract the policy was scoped to.
   */
  constructor (contractAddress) {
    super(`The session policy for ${contractAddress} grants no selectors.`)

    this.name = 'InvalidSessionPolicyError'
  }
}

/**
 * Thrown when a user operation reaches the paymaster without an owner signature.
 */
export class UnsignedUserOperationError extends Error {
  /**
   * Create an error for an operation submitted before the account signed its typed data.
   *
   * @param {string} trackingId - The tracking id of the unsigned operation.
   */
  constructor (trackingId) {
    super(`Operation ${trackingId} has no signature.`)

    this.name = 'UnsignedUserOperationError'
  }
}
