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

import { AccessKeyNotFoundError } from './errors.js'

/** @typedef {import('./providers/rpc-client.js').default} NearRpcClient */

/**
 * The nonce state of one access key, as last confirmed by the chain.
 *
 * @typedef {Object} AccessKeyNonce
 * @property {bigint} nonce - The highest nonce the chain has accepted for the key.
 * @property {number} blockHeight - The block at which the nonce was read.
 */

/**
 * A reservation handed out to a caller that is about to sign.
 *
 * @typedef {Object} NonceReservation
 * @property {bigint} value - The nonce to put in the transaction.
 * @property {number} reservedAt - The time the reservation was made, in milliseconds since the epoch.
 * @property {boolean} released - Whether the reservation was given back without being used.
 */

/**
 * The tuning knobs of the tracker.
 *
 * @typedef {Object} NonceTrackerOptions
 * @property {number} [resyncAfter] - The number of milliseconds after which the chain nonce is read again (default: 60000).
 * @property {number} [maxGap] - The largest number of unconfirmed nonces that may be handed out (default: 16).
 */

/**
 * The options used when the caller does not pass any.
 *
 * @type {NonceTrackerOptions}
 */
const DEFAULT_TRACKER_OPTIONS = { resyncAfter: 60_000, maxGap: 16 }

export default class NonceTracker {
  /**
   * Creates a nonce tracker for a single access key.
   *
   * @param {NearRpcClient} client - The rpc client used to read the access key from the chain.
   * @param {string} accountId - The account that owns the access key.
   * @param {string} publicKey - The public key of the access key, in `ed25519:<base58>` form.
   * @param {NonceTrackerOptions} [options] - How often to resync and how far ahead to run.
   */
  constructor (client, accountId, publicKey, options = {}) {
    /**
     * The client the tracker reads access keys through.
     *
     * @protected
     * @type {NearRpcClient}
     */
    this._client = client

    /**
     * The owner of the tracked key.
     *
     * @protected
     * @type {string}
     */
    this._accountId = accountId

    /**
     * The tracked public key.
     *
     * @protected
     * @type {string}
     */
    this._publicKey = publicKey

    /**
     * The effective tracker options, with defaults filled in.
     *
     * @protected
     * @type {NonceTrackerOptions}
     */
    this._options = { ...DEFAULT_TRACKER_OPTIONS, ...options }

    /**
     * The nonce read from the chain; empty until the first reservation.
     *
     * @protected
     * @type {AccessKeyNonce | undefined}
     */
    this._onChain = undefined

    /**
     * When the chain nonce was last read, in milliseconds since the epoch.
     *
     * @protected
     * @type {number | undefined}
     */
    this._syncedAt = undefined

    /**
     * The newest reservation, used to compute the next value without a round trip.
     *
     * @protected
     * @type {NonceReservation | undefined}
     */
    this._lastReservation = undefined

    /**
     * The sync request that is currently running, shared by concurrent callers.
     *
     * @protected
     * @type {Promise<AccessKeyNonce> | undefined}
     */
    this._syncing = undefined
  }

  /**
   * Reserves the next nonce for the tracked key.
   *
   * @returns {Promise<bigint>} A nonce that no other caller of this tracker will receive.
   */
  async next () {
    const reservation = await this.reserve()

    return reservation.value
  }

  /**
   * Reserves the next nonce and returns the full reservation record.
   *
   * @returns {Promise<NonceReservation>} The reserved nonce and when it was handed out.
   */
  async reserve () {
    const base = await this._sync()
    const previous = this._lastReservation && !this._lastReservation.released ? this._lastReservation.value : base.nonce

    this._lastReservation = { value: previous + 1n, reservedAt: Date.now(), released: false }

    return this._lastReservation
  }

  /**
   * Hands back a reservation that will not be used, so the value can be given out again.
   *
   * @param {NonceReservation} reservation - The reservation obtained from `reserve`.
   */
  release (reservation) {
    if (reservation === this._lastReservation) {
      reservation.released = true
    }
  }

  /**
   * Forgets the chain nonce so the next reservation reads it again.
   */
  reset () {
    this._onChain = undefined
    this._syncedAt = undefined
    this._lastReservation = undefined
  }

  /**
   * Reads the access key from the chain when the stored nonce is missing or stale.
   *
   * @protected
   * @returns {Promise<AccessKeyNonce>} The confirmed nonce of the access key.
   * @throws {AccessKeyNotFoundError} If the key is not registered on the account.
   */
  async _sync () {
    const stale = !this._syncedAt || Date.now() - this._syncedAt > this._options.resyncAfter

    if (this._onChain && !stale) {
      return this._onChain
    }

    this._syncing ??= this._client.query({
      request_type: 'view_access_key',
      finality: 'final',
      account_id: this._accountId,
      public_key: this._publicKey
    }).then((key) => {
      if (!key) {
        throw new AccessKeyNotFoundError(this._accountId, this._publicKey)
      }

      this._onChain = { nonce: BigInt(key.nonce), blockHeight: key.block_height }
      this._syncedAt = Date.now()

      return this._onChain
    }).finally(() => {
      this._syncing = undefined
    })

    return await this._syncing
  }
}
