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
 * The common ancestor of the litecoin wallet's own errors (see [BIP-44](https://github.com/bitcoin/bips/blob/master/bip-0044.mediawiki)).
 */
export class LitecoinError extends Error {
  /**
   * Creates a litecoin error.
   *
   * @param {string} message - What went wrong, in words a developer can act on.
   * @param {ErrorOptions} [options] - Standard options, used to keep the original cause.
   */
  constructor (message, options) {
    super(message, options)

    this.name = this.constructor.name
  }
}

/**
 * The wallet's unspent outputs don't cover the amount plus the fee.
 * @extends LitecoinError
 */
export class InsufficientFundsError extends LitecoinError {
  /**
   * Creates an insufficient-funds error.
   *
   * @param {bigint} required - The value needed, including the fee, in litoshis.
   * @param {bigint} available - The confirmed value the wallet could spend, in litoshis.
   */
  constructor (required, available) {
    super(`Needed ${required} litoshis but only ${available} are spendable.`)

    /**
     * The shortfall.
     *
     * @type {bigint}
     */
    this.shortfall = required - available
  }
}

/**
 * An output that is smaller than the dust threshold for its script type.
 */
export class DustOutputError extends ValueError {
  /**
   * Creates a dust-output error.
   *
   * @param {bigint} value - The output value that was refused.
   * @param {bigint} threshold The smallest value accepted for that script type.
   */
  constructor (value, threshold) {
    super(`An output of ${value} litoshis is below the dust threshold of ${threshold}.`)
  }
}

/**
 * The address string isn't a valid litecoin address for the configured network, for example a testnet 'tltc'
 * address passed to a mainnet wallet.
 */
export class InvalidLitecoinAddressError extends ValueError {}

/**
 * The node refused the transaction during relay. The reject reason from litecoin core is kept in the message.
 * Docs: https://eips.ethereum.org/EIPS/eip-4337
 */
export class BroadcastRejectedError extends TransactionError {
  /**
   * Creates a broadcast-rejected error.
   *
   * @param {string} reason - The reject reason reported by the node.
   * @param {number} [code] - The json-rpc error code, when the server forwarded one.
   */
  constructor (reason, code) {
    super(`The transaction was rejected: ${reason}`)

    /**
     * The code.
     *
     * @type {number | undefined}
     */
    this.code = code
  }
}

/**
 * A specialised rejection for inputs that were already spent by another transaction in the mempool or chain.
 */
export class DoubleSpendError extends BroadcastRejectedError {}

/**
 * The fee rate is below the node's current mempool floor, so the transaction would never propagate.
 * @extends {BroadcastRejectedError}
 */
export class FeeTooLowError extends BroadcastRejectedError {}

/**
 * A transaction that would exceed the standard weight a node relays.
 */
export class TransactionTooLargeError extends LitecoinError {
  /**
   * Creates a too-large error.
   *
   * @param {number} weight The estimated weight of the transaction, in weight units.
   */
  constructor (weight) {
    super(`The transaction weighs ${weight} wu, which is above the standardness limit.`)
  }
}

/**
 * An electrum session which the server closed or which stopped answering pings.
 */
export class ElectrumConnectionError extends LitecoinError {
  /**
   * Creates a connection error.
   *
   * @param {string} host - The host that dropped the connection.
   * @param {ErrorOptions | undefined} options - Options carrying the socket error as the cause.
   */
  constructor (host, options) {
    super(`Lost the connection to electrum server ${host}.`, options)
  }
}

/**
 * The electrum server answered a request with a json-rpc error object.
 */
export class ElectrumRequestError extends LitecoinError {
  /**
   * Creates a request error.
   *
   * @param {string} method - The method.
   * @param {string} detail - The error message the server returned.
   */
  constructor (method, detail) {
    super(`Electrum call ${method} failed: ${detail}`)
  }
}

/**
 * An mweb request sent to a server that doesn't index the extension block.
 */
export class MwebUnsupportedError extends LitecoinError {}

/**
 * The stealth address string can't be parsed: wrong prefix, wrong length or bad checksum.
 * @extends {ValueError}
 */
export class InvalidMwebAddressError extends ValueError {
  /**
   * Creates an invalid stealth address error.
   *
   * @param {string} address - The string that failed to parse.
   */
  constructor (address) {
    super(`'${address}' is not a valid mweb stealth address.`)
  }
}

/**
 * Thrown when a peg-out of mweb coins haven't yet matured in the extension block.
 */
export class PegOutImmatureError extends LitecoinError {
  /**
   * Creates a peg-out maturity error.
   *
   * @param {number} confirmations - How many confirmations the coins have.
   * @param {number} required - How many confirmations a peg-out needs.
   */
  constructor (confirmations, required) {
    super(`Peg-out needs ${required} confirmations, but the coins have ${confirmations}.`)
  }
}

/**
 * The view key in the wallet doesn't match the stealth address it's asked to scan for, so no outputs can be
 * recognised.
 * @extends {LitecoinError}
 */
export class ViewKeyMismatchError extends LitecoinError {}

/**
 * An input signature that didn't verify against the script of the output it spends.
 */
export class SignatureVerificationError extends LitecoinError {
  /**
   * Creates a signature verification error.
   *
   * @param {number} inputIndex The index of the input whose signature failed.
   */
  constructor (inputIndex) {
    super(`The signature for input ${inputIndex} does not verify.`)
  }
}
