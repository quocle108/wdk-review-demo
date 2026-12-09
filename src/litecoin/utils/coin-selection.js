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

import { DUST_LIMITS, MAX_STANDARD_TX_WEIGHT } from '../constants.js'
import { InsufficientFundsError, TransactionTooLargeError } from '../errors.js'

/** @typedef {import('../transports/electrum-client.js').ElectrumUnspent} ElectrumUnspent */

/**
 * The result of funding a payment from a set of unspent outputs.
 *
 * @typedef {Object} CoinSelection
 * @property {ElectrumUnspent[]} inputs - The outputs chosen to fund the transaction.
 * @property {bigint} change - The value returned to the sender, 0n when change would be dust.
 * @property {bigint} fee - The fee the transaction pays, in litoshis.
 */

/**
 * The per-part virtual sizes used to estimate the weight of a native segwit transaction.
 *
 * @typedef {Object} TxSizeModel
 * @property {number} overheadVbytes - The fixed size of version, locktime, counts and the segwit marker.
 * @property {number} inputVbytes - The size added by each p2wpkh input, witness discounted.
 * @property {number} outputVbytes - The size added by each p2wpkh output.
 */

/**
 * Virtual sizes used to estimate a p2wpkh-only transaction before it's signed.
 *
 * @type {TxSizeModel}
 */
export const P2WPKH_SIZE_MODEL = Object.freeze({ overheadVbytes: 11, inputVbytes: 68, outputVbytes: 31 })

/**
 * The number of witness units per virtual byte.
 *
 * @type {number}
 */
const WITNESS_SCALE_FACTOR = 4

/**
 * The most inputs a single selection may use. It keeps the transaction well under the standard weight even
 * when every input is a legacy one.
 *
 * @internal
 * @type {number}
 */
export const MAX_SELECTED_INPUTS = 500

/**
 * Picks unspent outputs to fund a payment, largest first, and computes change and fee.
 *
 * @param {ElectrumUnspent[]} utxos - The candidate outputs.
 * @param {bigint} amount - The value to pay, in litoshis.
 * @param {bigint} feeRate - The fee rate, in litoshis per virtual byte.
 * @param {TxSizeModel} [model] - The size model to estimate with (default: the p2wpkh model).
 * @returns {CoinSelection} The chosen inputs, the change and the fee.
 * @throws {InsufficientFundsError} If all outputs together can't cover the amount and fee.
 * @throws {TransactionTooLargeError} If funding the payment needs more inputs than a standard transaction can hold.
 */
export function selectCoins (utxos, amount, feeRate, model = P2WPKH_SIZE_MODEL) {
  const sorted = [...utxos].sort((a, b) => (b.value > a.value ? 1 : -1))
  const inputs = []
  let total = 0n

  for (const utxo of sorted) {
    if (inputs.length >= MAX_SELECTED_INPUTS) {
      throw new TransactionTooLargeError(estimateVsize(inputs.length, 2, model) * WITNESS_SCALE_FACTOR)
    }

    inputs.push(utxo)
    total += utxo.value

    const fee = BigInt(estimateVsize(inputs.length, 2, model)) * feeRate

    if (total >= amount + fee) {
      const change = total - amount - fee

      return change < DUST_LIMITS.p2wpkh ? { inputs, change: 0n, fee: fee + change } : { inputs, change, fee }
    }
  }

  throw new InsufficientFundsError(amount, total)
}

/**
 * Estimates the virtual size of a transaction.
 *
 * @param {number} inputCount - The number of inputs.
 * @param {number} outputCount - The number of outputs, including change.
 * @param {TxSizeModel} [model] - The size model (default: the p2wpkh model).
 * @returns {number} The estimated size in virtual bytes.
 */
export function estimateVsize (inputCount, outputCount, model = P2WPKH_SIZE_MODEL) {
  return model.overheadVbytes + inputCount * model.inputVbytes + outputCount * model.outputVbytes
}

/**
 * Tells whether a transaction of this shape stays under the relay limit.
 *
 * @param {number} inputCount - The number of inputs.
 * @param {number} outputCount - The number of outputs.
 * @returns {boolean} True if nodes would relay a transaction of that size.
 */
export function isStandardSize (inputCount, outputCount) {
  return estimateVsize(inputCount, outputCount) * WITNESS_SCALE_FACTOR <= MAX_STANDARD_TX_WEIGHT
}
