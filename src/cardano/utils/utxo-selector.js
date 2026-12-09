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

import { InsufficientFundsError } from '../errors.js'

/**
 * One quantity inside a utxo value.
 *
 * @typedef {Object} UtxoAmount
 * @property {string} unit - `lovelace`, or the policy id followed by the hex asset name.
 * @property {string} quantity - The quantity as a decimal string.
 */

/**
 * An unspent transaction output owned by the wallet.
 *
 * @typedef {Object} Utxo
 * @property {string} txHash - The hash of the transaction that created the output.
 * @property {number} outputIndex - The position of the output in that transaction.
 * @property {UtxoAmount[]} amount - The lovelace and assets locked in the output.
 * @property {string | undefined} dataHash - The datum hash attached to the output, if any.
 */

/**
 * The outcome of a coin selection.
 *
 * @typedef {Object} CoinSelection
 * @property {Utxo[]} inputs - The outputs chosen to fund the transaction.
 * @property {bigint} inputLovelace - The total lovelace of the chosen inputs.
 * @property {bigint} change - The lovelace returned to the wallet after the target and fee.
 */

/**
 * The selection target: what must be paid and what is already known about the fee.
 *
 * @typedef {Object} SelectionTarget
 * @property {bigint} lovelace - The lovelace the outputs must receive.
 * @property {bigint} feeEstimate - The fee expected for the transaction, in lovelace.
 * @property {bigint} minChange - The smallest change output the ledger accepts.
 */

/**
 * How the selector orders candidate outputs.
 *
 * @typedef {Object} SelectionStrategy
 * @property {'largest-first' | 'random-improve'} order - The order inputs are tried in.
 * @property {number} maxInputs - The largest number of inputs a selection may use.
 */

/**
 * The strategy used when the caller does not choose one.
 *
 * @type {SelectionStrategy}
 */
export const DEFAULT_STRATEGY = { order: 'largest-first', maxInputs: 120 }

/**
 * Returns the lovelace stored in an unspent output.
 *
 * @param {Utxo} utxo - The output to read.
 * @returns {bigint} The ada part of the output value, in lovelace.
 */
export function lovelaceOf (utxo) {
  const entry = utxo.amount.find((a) => a.unit === 'lovelace')

  return entry ? BigInt(entry.quantity) : 0n
}

export default class UtxoSelector {
  /**
   * Creates a coin selector over a set of unspent outputs.
   *
   * @param {Utxo[]} utxos - The outputs available for spending.
   * @param {SelectionStrategy} [strategy] - The ordering and input cap to apply.
   */
  constructor (utxos, strategy = DEFAULT_STRATEGY) {
    /**
     * The outputs available for spending.
     *
     * @protected
     * @type {Utxo[]}
     */
    this._utxos = utxos

    /**
     * The ordering and input cap.
     *
     * @protected
     * @type {SelectionStrategy}
     */
    this._strategy = strategy

    /**
     * The outputs sorted by lovelace, computed on the first selection.
     *
     * @protected
     * @type {Utxo[] | undefined}
     */
    this._sorted = undefined

    /**
     * The outcome of the last successful selection.
     *
     * @protected
     * @type {CoinSelection | undefined}
     */
    this._lastSelection = undefined

    /**
     * The target of the last selection attempt, kept so a retry with a higher fee can reuse it.
     *
     * @protected
     * @type {SelectionTarget | undefined}
     */
    this._lastTarget = undefined

    /**
     * The total lovelace of every output, computed once.
     *
     * @protected
     * @type {bigint | undefined}
     */
    this._total = undefined
  }

  /**
   * Picks outputs that cover the target plus fee and leave valid change.
   *
   * @param {SelectionTarget} target - The amount, fee and minimum change to satisfy.
   * @returns {CoinSelection} The chosen inputs and the resulting change.
   * @throws {RangeError} If the target amount is not positive.
   * @throws {InsufficientFundsError} If all outputs together cannot cover the target.
   */
  select (target) {
    if (target.lovelace <= 0n) {
      throw new RangeError('The amount to select for must be positive.')
    }

    this._lastTarget = target
    this._total ??= this._utxos.reduce((sum, u) => sum + lovelaceOf(u), 0n)

    const needed = target.lovelace + target.feeEstimate

    if (this._total < needed) {
      throw new InsufficientFundsError(this._total, needed)
    }

    const inputs = []
    let inputLovelace = 0n

    for (const utxo of this._ordered()) {
      if (inputs.length >= this._strategy.maxInputs) {
        break
      }

      inputs.push(utxo)
      inputLovelace += lovelaceOf(utxo)

      const change = inputLovelace - needed

      if (change === 0n || change >= target.minChange) {
        this._lastSelection = { inputs, inputLovelace, change }

        return this._lastSelection
      }
    }

    throw new InsufficientFundsError(inputLovelace, needed + target.minChange)
  }

  /**
   * Repeats the last selection with a higher fee.
   *
   * @param {bigint} feeEstimate - The new fee, in lovelace.
   * @returns {CoinSelection} The inputs and change for the updated fee.
   */
  reselect (feeEstimate) {
    return this.select({ ...this._lastTarget, feeEstimate })
  }

  /** @private */
  _ordered () {
    if (!this._sorted) {
      this._sorted = [...this._utxos].sort((a, b) => (lovelaceOf(b) > lovelaceOf(a) ? 1 : -1))

      if (this._strategy.order === 'random-improve') {
        this._sorted.sort(() => Math.random() - 0.5)
      }
    }

    return this._sorted
  }
}
