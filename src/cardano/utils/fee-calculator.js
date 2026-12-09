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

/** @typedef {import('./protocol-parameters.js').CardanoProtocolParameters} CardanoProtocolParameters */

/**
 * The approximate serialized sizes used to estimate a transaction before it is built.
 *
 * @typedef {Object} TxSizeModel
 * @property {number} baseBytes - The bytes of an empty body with its witness set header.
 * @property {number} inputBytes - The bytes each input adds, including its vkey witness.
 * @property {number} outputBytes - The bytes each ada-only output adds.
 */

/**
 * A fee estimate together with the size it was computed for.
 *
 * @typedef {Object} InternalFeeBreakdown
 * @property {number} bytes - The estimated serialized size of the transaction.
 * @property {bigint} sizeFee - The fee charged for those bytes.
 * @property {bigint} constantFee - The fixed part of the fee.
 */

/**
 * The size model of a shelley-era key-witnessed transaction.
 *
 * @type {TxSizeModel}
 */
export const SHELLEY_SIZE_MODEL = { baseBytes: 160, inputBytes: 140, outputBytes: 65 }

/**
 * The size model used for outputs that carry native assets.
 * Reference: [the API reference](https://api.example-explorer.io/docs#tag/transactions)
 *
 * @type {TxSizeModel}
 */
export const MULTI_ASSET_SIZE_MODEL = { baseBytes: 160, inputBytes: 140, outputBytes: 120 }

export default class FeeCalculator {
  /**
   * Creates a fee calculator for a set of protocol parameters.
   *
   * @param {CardanoProtocolParameters} parameters - The fee coefficients and size limits of the current epoch.
   * @param {TxSizeModel} [sizeModel] - The byte sizes used for estimates.
   */
  constructor (parameters, sizeModel = SHELLEY_SIZE_MODEL) {
    /**
     * The protocol parameters the calculator prices with.
     *
     * @protected
     * @type {import('./protocol-parameters.js').CardanoProtocolParameters}
     */
    this._parameters = parameters

    /**
     * The byte sizes used for estimates.
     *
     * @protected
     * @type {TxSizeModel}
     */
    this._sizeModel = sizeModel

    /**
     * The breakdown of the last estimate, exposed for fee details screens.
     *
     * @protected
     * @type {{ bytes: number, sizeFee: bigint, constantFee: bigint } | undefined}
     */
    this._lastBreakdown = undefined

    /**
     * The smallest lovelace an ada-only output must carry, computed once from `coinsPerUtxoByte`.
     *
     * @protected
     * @type {bigint | undefined}
     */
    this._minAdaPerOutput = undefined
  }

  /**
   * Estimates the fee of a transaction with the given number of inputs and outputs.
   *
   * @param {number} inputs - How many unspent outputs the transaction spends, each adding its input and witness bytes.
   * @param {number} outputs - The outputs.
   * @returns {bigint} The estimated fee in lovelace.
   */
  estimate (inputs, outputs) {
    const bytes = this._sizeModel.baseBytes + inputs * this._sizeModel.inputBytes + outputs * this._sizeModel.outputBytes

    return this.priceBytes(bytes)
  }

  /**
   * Prices a transaction of a known size.
   *
   * @param {number} bytes - The serialized size of the signed transaction.
   * @returns {bigint} The minimum fee in lovelace.
   */
  priceBytes (bytes) {
    const sizeFee = BigInt(bytes) * this._parameters.fee.minFeeA
    const constantFee = this._parameters.fee.minFeeB

    this._lastBreakdown = { bytes, sizeFee, constantFee }

    return sizeFee + constantFee
  }

  /**
   * Returns the parts of the last estimate.
   *
   * @returns {FeeBreakdown | undefined} The size, size fee and constant fee, or undefined before the first estimate.
   */

  getLastBreakdown () {
    return this._lastBreakdown
  }

  /**
   * Returns the minimum ada an output without assets must hold.
   *
   * @returns {bigint} The minimum lovelace of an ada-only output.
   */
  minAdaPerOutput () {
    this._minAdaPerOutput ??= BigInt(this._sizeModel.outputBytes + 160) * this._parameters.coinsPerUtxoByte

    return this._minAdaPerOutput
  }
}
