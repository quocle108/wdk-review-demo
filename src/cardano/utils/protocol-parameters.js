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

/** @typedef {import('../providers/blockfrost-client.js').default} BlockfrostClient */

/**
 * The linear fee coefficients of the network.
 *
 * @typedef {Object} LinearFee
 * @property {bigint} minFeeA - The lovelace charged per byte of transaction (the `a` coefficient).
 * @property {bigint} minFeeB - The constant lovelace added to every transaction (the `b` coefficient).
 */

/**
 * The deposits locked by certificates.
 *
 * @typedef {Object} CertificateDeposits
 * @property {bigint} keyDeposit - The lovelace locked when a stake key is registered.
 * @property {bigint} poolDeposit - The lovelace locked when a stake pool is registered.
 */

/**
 * The protocol parameters the wallet needs to build transactions.
 *
 * @typedef {Object} CardanoProtocolParameters
 * @property {number} epoch - The epoch the parameters apply to.
 * @property {LinearFee} fee - The linear fee coefficients.
 * @property {CertificateDeposits} deposits - The stake key and pool deposits.
 * @property {bigint} coinsPerUtxoByte - The lovelace each byte of an output must carry.
 * @property {number} maxTxSize - The largest serialized transaction size, in bytes.
 * @property {number} maxValueSize - The largest serialized output value, in bytes.
 */

/**
 * The parameters assumed by offline code paths when the provider cannot be reached.
 *
 * @type {CardanoProtocolParameters}
 */
export const BABBAGE_DEFAULTS = Object.freeze({
  epoch: 0,
  fee: { minFeeA: 44n, minFeeB: 155_381n },
  deposits: { keyDeposit: 2_000_000n, poolDeposit: 500_000_000n },
  coinsPerUtxoByte: 4_310n,
  maxTxSize: 16_384,
  maxValueSize: 5_000
})

export default class ProtocolParametersCache {
  /**
   * Creates a cache that keeps the protocol parameters of the current epoch.
   *
   * @param {BlockfrostClient} provider - The client used to read `/epochs/latest/parameters`.
   */
  constructor (provider) {
    /**
     * The provider the parameters are read from.
     *
     * @protected
     * @type {BlockfrostClient}
     */
    this._provider = provider

    /**
     * The parameters of the epoch that was current at the last read.
     *
     * @protected
     * @type {CardanoProtocolParameters | undefined}
     */
    this._current = undefined

    /**
     * The linear fee coefficients, split out because fee code asks for them most often.
     *
     * @protected
     * @type {LinearFee | undefined}
     */
    this._fee = undefined

    /**
     * The certificate deposits of the current epoch.
     *
     * @protected
     * @type {CertificateDeposits | undefined}
     */
    this._deposits = undefined

    /**
     * The read that is in progress, shared by concurrent callers.
     *
     * @protected
     * @type {Promise<CardanoProtocolParameters> | undefined}
     */
    this._loading = undefined

    /**
     * The slot at which the current epoch ends, after which the parameters are read again.
     *
     * @protected
     * @type {number | undefined}
     */
    this._validUntilSlot = undefined
  }

  /**
   * Returns the parameters of the current epoch.
   *
   * @param {number} currentSlot - The slot of the chain tip, used to detect an epoch change.
   * @returns {Promise<CardanoProtocolParameters>} The fee, deposit and size limits in force.
   */
  async get (currentSlot) {
    if (this._current && currentSlot < this._validUntilSlot) {
      return this._current
    }

    this._loading ??= this._load().finally(() => {
      this._loading = undefined
    })

    return await this._loading
  }

  /**
   * Returns only the linear fee coefficients.
   *
   * @param {number} currentSlot - The slot of the chain tip.
   * @returns {Promise<LinearFee>} The per-byte and constant fee terms.
   */
  async getFee (currentSlot) {
    if (!this._fee || currentSlot >= this._validUntilSlot) {
      await this.get(currentSlot)
    }

    return this._fee
  }

  /**
   * Returns only the certificate deposits.
   *
   * @param {number} currentSlot - The slot of the chain tip.
   * @returns {Promise<CertificateDeposits>} The key and pool deposits.
   */
  async getDeposits (currentSlot) {
    if (!this._deposits || currentSlot >= this._validUntilSlot) {
      await this.get(currentSlot)
    }

    return this._deposits
  }

  /**
   * Drops the stored parameters.
   */
  clear () {
    this._current = undefined
    this._fee = undefined
    this._deposits = undefined
    this._validUntilSlot = undefined
  }

  /**
   * Reads the parameters and the epoch boundary from the provider.
   *
   * @protected
   * @returns {Promise<CardanoProtocolParameters>} The freshly loaded parameters.
   */
  async _load () {
    const [raw, epoch] = await Promise.all([
      this._provider.get('/epochs/latest/parameters'),
      this._provider.get('/epochs/latest')
    ])

    this._fee = { minFeeA: BigInt(raw.min_fee_a), minFeeB: BigInt(raw.min_fee_b) }
    this._deposits = { keyDeposit: BigInt(raw.key_deposit), poolDeposit: BigInt(raw.pool_deposit) }
    this._current = {
      epoch: raw.epoch,
      fee: this._fee,
      deposits: this._deposits,
      coinsPerUtxoByte: BigInt(raw.coins_per_utxo_size),
      maxTxSize: raw.max_tx_size,
      maxValueSize: Number(raw.max_val_size)
    }
    this._validUntilSlot = epoch.end_time

    return this._current
  }
}
