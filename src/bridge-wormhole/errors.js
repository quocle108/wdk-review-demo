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
 * A pair of chains that the token bridge cannot connect.
 */
export class UnsupportedRouteError extends Error {
  /**
   * Create an error for a pair of chains or a token that wormhole cannot bridge.
   *
   * @param {number} fromChain - The from chain.
   * @param {number} toChain - The wormhole id of the destination chain.
   */
  constructor (fromChain, toChain) {
    super(`No wormhole route from chain ${fromChain} to chain ${toChain}.`)

    this.name = 'UnsupportedRouteError'
  }
}

/**
 * A wormhole message whose signed VAA is not yet available from the guardian api.
 */
export class VaaNotFoundError extends Error {
  /**
   * Create an error for a message whose VAA the guardians have not published yet.
   *
   * @param {string} messageKey - The chain, emitter and sequence joined with slashes.
   * @param {number | undefined} attempts - How many lookups were made before giving up (default: 1).
   */
  constructor (messageKey, attempts = 1) {
    super(`No signed VAA found for ${messageKey} after ${attempts} attempt(s).`)

    this.name = 'VaaNotFoundError'

    /**
     * The number of lookups that were made.
     *
     * @type {number}
     */
    this.attempts = attempts
  }
}

/**
 * A VAA that is malformed, carries an unexpected payload or lacks guardian quorum.
 * @extends Error
 */
export class InvalidVaaError extends Error {
  /**
   * Create an error for a VAA that cannot be parsed or fails quorum.
   *
   * @param {string} reason - Why the VAA was rejected.
   */
  constructor (reason) {
    super(reason)

    this.name = 'InvalidVaaError'
  }
}

/**
 * Thrown if a bridge fee is above the ceiling set in the protocol configuration.
 */
export class BridgeFeeExceededError extends Error {
  /**
   * Create an error for a bridge whose fee is above the configured maximum.
   *
   * @param {bigint} fee - The fee the bridge would cost.
   * @param {bigint} maximum - The configured bridge max fee.
   */
  constructor (fee, maximum) {
    super(`The bridge fee ${fee} exceeds the maximum of ${maximum}.`)

    this.name = 'BridgeFeeExceededError'
  }
}

/**
 * A token bridge transfer which has already been completed on its target chain.
 * @extends Error
 */
export class TransferAlreadyRedeemedError extends Error {
  /**
   * Create an error for a redeem of a transfer that was already completed.
   *
   * @param {string} messageKey - The message that was already redeemed.
   */
  constructor (messageKey) {
    super(`Transfer ${messageKey} has already been redeemed.`)

    this.name = 'TransferAlreadyRedeemedError'
  }
}
