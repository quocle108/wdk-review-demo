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

import { TransactionError, ValueError } from '@tetherto/wdk-wallet'

/**
 * Extra context attached to errors that originate from a broadcast transaction.
 *
 * @typedef {Object} CosmosTxErrorContext
 * @property {string} [txHash] - The hash of the transaction that failed, if the node returned one.
 * @property {number} [code] - The abci response code reported by the node.
 * @property {string} [codespace] - The sdk module that produced the error code (e.g. 'sdk', 'staking').
 */

/**
 * The root of every error thrown by the cosmos wallet. Callers can catch this class to handle any
 * chain-specific failure in one place.
 */
export class CosmosWalletError extends Error {
  /**
   * Creates a new cosmos wallet error.
   *
   * @param {string} message - A human-readable explanation of what went wrong.
   * @param {ErrorOptions} [options] - Standard error options, used to chain the underlying cause.
   */
  constructor (message, options) {
    super(message, options)

    this.name = this.constructor.name
  }
}

/**
 * A string which is not valid bech32 or decodes with a prefix other than the configured chain's.
 */
export class InvalidBech32AddressError extends ValueError {
  /**
   * Creates an invalid bech32 address error.
   *
   * @param {string} address - The rejected input, echoed back so callers can show it to the user.
   * @param {string} expectedPrefix - The human-readable part the active chain requires.
   */
  constructor (address, expectedPrefix) {
    super(`'${address}' is not a valid bech32 address for prefix '${expectedPrefix}'.`)

    /** @private */
    this._address = address
  }
}

/**
 * Signals that the node answered check-tx or deliver-tx with a non-zero code. The code and codespace are
 * kept so that callers can tell a sequence mismatch from an out-of-gas failure.
 */
export class CosmosBroadcastError extends TransactionError {
  /**
   * Creates a broadcast error from a node response.
   *
   * @param {string} rawLog - The raw log string returned by the node.
   * @param {CosmosTxErrorContext} context - Where in the chain the failure was reported.
   */
  constructor (rawLog, context) {
    super(`Broadcast rejected: ${rawLog}`)

    /**
     * Where in the chain the failure was reported.
     *
     * @type {CosmosTxErrorContext}
     */
    this.context = context
  }
}

/**
 * A broadcast whose signed sequence no longer matches the account's on-chain sequence, typically because
 * another client used the same key in the meantime.
 */
export class SequenceMismatchError extends CosmosBroadcastError {}

/**
 * Indicates that the fee attached to a transaction is lower than the validator's minimum gas price.
 */
export class InsufficientFeeError extends CosmosBroadcastError {}

/**
 * The simulated gas usage went past the limit set in the fee. Re-estimating with a higher adjustment usually
 * fixes it.
 */
export class OutOfGasError extends CosmosBroadcastError {}

/**
 * A memo that is longer than the ante handler accepts.
 */
export class MemoTooLongError extends ValueError {
  /**
   * Creates a memo-length error.
   *
   * @param {number} length - The number of bytes the rejected memo takes once utf-8 encoded.
   * @param {number} limit - The largest memo length the chain accepts.
   */
  constructor (length, limit) {
    super(`The memo is ${length} bytes long, but at most ${limit} bytes are allowed.`)
  }
}

/**
 * An lcd or rpc endpoint that can't be reached in time or replies with something other than json.
 */
export class CosmosNodeUnavailableError extends CosmosWalletError {
  /**
   * Creates a node-unavailable error.
   *
   * @param {string} endpoint - The base url of the node that didn't answer.
   * @param {ErrorOptions} [options] - Error options carrying the transport failure as the cause.
   */
  constructor (endpoint, options) {
    super(`The cosmos node at ${endpoint} is not reachable.`, options)

    /**
     * The base url of the node that didn't answer, kept for logging.
     *
     * @type {string}
     */
    this.endpoint = endpoint
  }
}

/**
 * The chain id reported by the node differs from the one the wallet was configured with. Signing for the
 * wrong chain would produce a transaction no validator accepts, so the wallet refuses early.
 */
export class ChainIdMismatchError extends CosmosWalletError {
  /**
   * Creates a chain-id mismatch error.
   *
   * @param {string} expected - The chain id from the wallet configuration.
   * @param {string} actual - The chain id the node announced in its status response.
   */
  constructor (expected, actual) {
    super(`Expected chain '${expected}', but the node is on '${actual}'.`)
  }
}

/**
 * A validator operator address that the staking module has no record of.
 */
export class UnknownValidatorError extends CosmosWalletError {
  /**
   * Creates an unknown-validator error.
   *
   * @param {string} operatorAddress - The 'cosmosvaloper1…' address that couldn't be found.
   */
  constructor (operatorAddress) {
    super(`No validator with operator address '${operatorAddress}' exists.`)
  }
}

/**
 * A redelegation that would start from a validator the account is still redelegating away from.
 */
export class TransitiveRedelegationError extends CosmosWalletError {}

/**
 * The account has hit the per-pair limit of concurrent unbonding entries (seven on the hub) and must wait for
 * one to mature.
 */
export class TooManyUnbondingEntriesError extends CosmosWalletError {}

/**
 * A denomination that is neither a native denom nor an ibc voucher the account holds.
 */
export class UnsupportedDenomError extends ValueError {
  /**
   * Creates an unsupported-denomination error.
   *
   * @param {string} denom - The denomination string the caller supplied.
   */
  constructor (denom) {
    super(`Denomination '${denom}' is not supported by this wallet.`)
  }
}

/**
 * Indicates that an account exists in the keyring but has never received funds, so the auth module has no
 * account number or sequence for it yet.
 */
export class AccountNotInitializedError extends CosmosWalletError {
  /**
   * Creates an account-not-initialized error.
   *
   * @param {string} address - The bech32 address whose auth record is missing.
   */
  constructor (address) {
    super(`Account ${address} has no on-chain record yet; fund it before sending transactions.`)
  }
}
