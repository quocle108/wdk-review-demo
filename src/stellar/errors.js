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

import { ValueError } from '@tetherto/wdk-wallet'

/**
 * The Horizon result codes that mean the source account cannot cover a payment plus its reserve.
 *
 * @internal
 * @type {Set<string>}
 */
const UNDERFUNDED_CODES = new Set(['op_underfunded', 'op_low_reserve', 'tx_insufficient_balance'])

/**
 * The prefix every error message produced by this module starts with, so callers can grep logs for it.
 *
 * @type {string}
 */
const MESSAGE_PREFIX = '[wdk-wallet-stellar]'

/**
 * The base class of every error raised by the Stellar wallet module.
 */
export class StellarWalletError extends Error {
  /**
   * Creates a new error tagged with the module prefix.
   *
   * @param {string} message - A human-readable explanation of what went wrong.
   */
  constructor (message) {
    super(`${MESSAGE_PREFIX} ${message}`)

    this.name = this.constructor.name
  }
}

/**
 * A Horizon problem response that rejected a submitted transaction or a query the server could not process.
 */
export class HorizonRequestError extends StellarWalletError {
  /**
   * Creates a new error from a Horizon problem response.
   *
   * @param {number} status - The HTTP status code Horizon answered with.
   * @param {string} title - The short summary from the problem document.
   * @param {string[]} [resultCodes] - The operation-level result codes reported for a rejected transaction (default: null).
   */
  constructor (status, title, resultCodes = null) {
    super(`Horizon answered ${status}: ${title}`)

    /**
     * The HTTP status code Horizon answered with.
     *
     * @type {number}
     */
    this.status = status

    /**
     * The operation-level result codes, when Horizon rejected a submitted transaction.
     *
     * @type {string[]}
     */
    this.resultCodes = resultCodes ?? []
  }

  /**
   * Whether the rejection happened because the source account lacked funds or reserve.
   *
   * @type {boolean}
   */
  get isUnderfunded () {
    return this.resultCodes.some(code => UNDERFUNDED_CODES.has(code))
  }
}

/**
 * An account that has never been created on the ledger.
 */
export class AccountNotFoundError extends HorizonRequestError {
  /**
   * Creates a new error for the missing account.
   *
   * @param {string} accountId - The G-address that Horizon could not find.
   */
  constructor (accountId) {
    super(404, `account ${accountId} does not exist`)

    /**
     * The G-address that Horizon could not find.
     *
     * @type {string}
     */
    this.accountId = accountId
  }
}

/**
 * A payment that would leave the source account below its minimum balance.
 */
export class ReserveViolationError extends StellarWalletError {
  /**
   * Creates a new error describing the reserve shortfall.
   *
   * @param {bigint} required - The minimum balance, in stroops, the account must keep.
   * @param {bigint} available - The balance, in stroops, that would remain after the payment.
   */
  constructor (required, available) {
    super(`the payment would leave ${available} stroops, below the ${required} stroop reserve`)

    /**
     * The minimum balance, in stroops, that the account must keep.
     *
     * @type {bigint}
     */
    this.required = required

    /**
     * The balance, in stroops, that would remain after the payment.
     *
     * @type {bigint}
     */
    this.available = available
  }
}

/**
 * An issued-asset payment whose destination account holds no trustline for the asset.
 */
export class MissingTrustlineError extends StellarWalletError {
  /**
   * Creates a new error naming the asset and the destination.
   *
   * @param {string} destination - The G-address that lacks the trustline.
   * @param {string} asset - The asset in `CODE:ISSUER` form.
   */
  constructor (destination, asset) {
    super(`${destination} has no trustline for ${asset}`)
  }
}

/**
 * A memo value that cannot be encoded as the requested memo type.
 */
export class InvalidMemoError extends ValueError {
  /**
   * Creates a new error for the rejected memo.
   *
   * @param {string} kind - The memo type that was requested.
   * @param {string} reason - Why the memo value cannot be encoded as that type.
   */
  constructor (kind, reason) {
    super(`invalid ${kind} memo: ${reason}`)
  }
}

/**
 * An asset descriptor whose code or issuer does not match the alphanum4 or alphanum12 format.
 */
export class InvalidAssetError extends ValueError {
  /**
   * Creates a new error for the malformed asset descriptor.
   *
   * @param {string} descriptor - The asset string the caller passed in.
   */
  constructor (descriptor) {
    super(`cannot parse asset '${descriptor}'`)
  }
}

/**
 * A Soroban simulation that reported an error, meaning the real transaction would fail on submission.
 */
export class SimulationFailedError extends StellarWalletError {
  /**
   * Creates a new error carrying the diagnostic events of the failed simulation.
   *
   * @param {string} reason - The error string returned by the `simulateTransaction` RPC call.
   * @param {string[]} [events] - The base64 XDR diagnostic events emitted during simulation (default: null).
   */
  constructor (reason, events = null) {
    super(`simulation failed: ${reason}`)

    /**
     * The base64 XDR diagnostic events emitted during simulation.
     *
     * @type {string[]}
     */
    this.events = events ?? []
  }
}

/**
 * Archived ledger entries in the footprint of a Soroban invocation, which need a restore operation before the
 * invocation can run.
 */
export class ArchivedEntryError extends SimulationFailedError {
  /**
   * Creates a new error for the archived footprint.
   *
   * @param {number} entryCount - How many ledger entries need a restore operation first.
   */
  constructor (entryCount) {
    super(`${entryCount} ledger entries are archived and need a restore`)
  }
}

/**
 * A strict-send or strict-receive path search that found no route between the two assets.
 */
export class NoPathFoundError extends StellarWalletError {
  /**
   * Creates a new error naming both ends of the missing route.
   *
   * @param {string} sourceAsset - The asset the sender wants to spend.
   * @param {string} destinationAsset - The asset the recipient must receive.
   */
  constructor (sourceAsset, destinationAsset) {
    super(`no payment path from ${sourceAsset} to ${destinationAsset}`)
  }
}

/**
 * A signed transaction that reached Horizon after its upper time bound had passed.
 */
export class TransactionExpiredError extends HorizonRequestError {
  /**
   * Creates a new error for the expired envelope.
   *
   * @param {string} hash - The hex hash of the transaction that came in too late.
   */
  constructor (hash) {
    super(400, `transaction ${hash} is past its max time`, ['tx_too_late'])
  }
}
