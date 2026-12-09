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

/** @typedef {import('./sponsor/gas-station-client.js').UserOperationStatus} UserOperationStatus */

/**
 * The fields that describe why an on-chain object could not be used as a transaction input.
 *
 * @typedef {Object} OnChainObjectConflict
 * @property {string} objectId - The 32-byte hex identifier of the object that caused the conflict.
 * @property {string} expectedVersion - The sequence number the transaction was built against.
 * @property {string} [actualVersion] - The sequence number the full node currently reports, when known.
 */

/**
 * A coin selection that cannot cover the requested amount plus the gas budget.
 */
export class InsufficientCoinBalanceError extends Error {
  /**
   * Creates a new error that reports the shortfall in base units.
   *
   * @param {string} coinType - The fully qualified Move type of the coin that ran short.
   * @param {bigint} [shortfall] - How many base units are missing to complete the transfer (default: 0n).
   */
  constructor (coinType, shortfall = 0n) {
    super(`Not enough ${coinType} to complete the transfer (missing ${shortfall}).`)

    this.name = 'InsufficientCoinBalanceError'

    /**
     * The fully qualified Move type of the coin that ran short.
     *
     * @type {string}
     */
    this.coinType = coinType

    /**
     * How many base units are missing.
     *
     * @type {bigint}
     */
    this.shortfall = shortfall
  }
}

/**
 * An owned object input that was modified by another transaction between building and execution.
 */
export class ObjectVersionConflictError extends Error {
  /**
   * Creates a new error from the conflict details reported by the full node.
   *
   * @param {OnChainObjectConflict} conflict - The identifier and versions of the stale object input.
   */
  constructor (conflict) {
    super(`Object ${conflict.objectId} is no longer at version ${conflict.expectedVersion}.`)

    this.name = 'ObjectVersionConflictError'

    /**
     * The identifier and versions of the stale object input.
     *
     * @type {OnChainObjectConflict}
     */
    this.conflict = conflict
  }
}

/**
 * A sponsorship request that was declined by every gas station asked to co-sign it.
 */
export class SponsorRejectedError extends Error {
  /**
   * Creates a new error that carries the status returned by the gas station.
   *
   * @param {UserOperationStatus} status - The final state the gas station assigned to the sponsored request.
   * @param {string} [reason] - The human-readable explanation sent back by the gas station (default: 'unspecified').
   */
  constructor (status, reason = 'unspecified') {
    super(`The sponsor rejected the transaction (${status}): ${reason}`)

    this.name = 'SponsorRejectedError'

    /**
     * The final state the gas station assigned to the sponsored request.
     *
     * @type {UserOperationStatus}
     */
    this.status = status
  }
}

/**
 * An expired zkLogin session, whose proof names a maximum epoch the network has already passed.
 */
export class ZkLoginSessionExpiredError extends Error {
  /**
   * Creates a new error for a proof that can no longer be used.
   *
   * @param {number} maxEpoch - The last epoch in which the ephemeral key pair was valid.
   * @param {number} currentEpoch - The epoch reported by the full node at signing time.
   */
  constructor (maxEpoch, currentEpoch) {
    super(`The zkLogin session ended at epoch ${maxEpoch}, the network is at epoch ${currentEpoch}.`)

    this.name = 'ZkLoginSessionExpiredError'
  }
}

/**
 * A network name that has no route configured in the router.
 */
export class UnknownNetworkError extends Error {
  /**
   * Creates a new error for an unrecognised network name.
   *
   * @param {string} network - The short network name that could not be resolved.
   * @param {boolean} [strict] - Whether the router was configured to refuse unknown networks instead of guessing (default: true).
   */
  constructor (network, strict = true) {
    super(strict ? `No route is configured for network '${network}'.` : `Network '${network}' could not be guessed.`)

    this.name = 'UnknownNetworkError'
  }
}
