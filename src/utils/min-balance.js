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

import { MIN_BALANCE_SCHEDULE } from '../constants.js'

/** @typedef {import('../constants.js').MinBalanceSchedule} MinBalanceSchedule */

/**
 * Everything an account holds or has created that raises the balance it must keep locked.
 *
 * @typedef {Object} AccountFootprint
 * @property {number} assetCount - How many ASAs the account is opted into.
 * @property {number} createdAssets - How many ASAs the account created and still manages.
 * @property {number} appOptIns - How many applications hold local state for the account.
 * @property {number} createdApps - How many applications the account created.
 * @property {number} extraPages - The extra program pages allocated across the account's created applications.
 */

/**
 * An algo balance split into the locked minimum and the part the owner may move.
 *
 * @typedef {Object} SpendableBreakdown
 * @property {bigint} balance - The full balance of the account, in microalgos.
 * @property {bigint} locked - The part of the balance that must stay in the account.
 * @property {bigint} spendable - What can still be sent or paid as fees.
 * @property {bigint} [onchainBalance] - The balance last confirmed by the node, when it differs from the cached one.
 */

/**
 * Per-slot deposits charged for the key-value storage an application declares.
 *
 * @typedef {Object} SchemaCost
 * @property {bigint} perUint - The microalgos locked per integer slot of an application schema.
 * @property {bigint} perByteSlice - The microalgos locked per byte-slice slot of an application schema.
 */

/**
 * The cost of each key-value slot that an application's global or local schema declares.
 *
 * @type {SchemaCost}
 */
const SCHEMA_COST = {
  perUint: 28_500n,
  perByteSlice: 50_000n
}

/**
 * An account that holds nothing but algos, used as the starting point of every calculation.
 *
 * @type {AccountFootprint}
 */
export const EMPTY_FOOTPRINT = Object.freeze({
  assetCount: 0,
  createdAssets: 0,
  appOptIns: 0,
  createdApps: 0,
  extraPages: 0
})

/**
 * Computes the minimum balance of an account from what it holds.
 *
 * @param {AccountFootprint} footprint - The assets and applications associated with the account.
 * @param {MinBalanceSchedule} [schedule] - The protocol amounts to apply; uses the current consensus values when omitted.
 * @returns {bigint} The microalgos the account must keep to stay valid.
 */
export function computeMinBalance (footprint, schedule = MIN_BALANCE_SCHEDULE) {
  const assets = BigInt(footprint.assetCount + footprint.createdAssets)
  const apps = BigInt(footprint.appOptIns + footprint.createdApps)

  return schedule.base +
    assets * schedule.perAsset +
    apps * schedule.perAppOptIn +
    BigInt(footprint.extraPages) * schedule.perAppOptIn
}

/**
 * Computes how much extra balance a new application will lock in its creator's account.
 *
 * @param {number} uints The number of integer slots in the global schema.
 * @param {number} byteSlices - The byte slices.
 * @returns {bigint} The additional microalgos required on top of the current minimum.
 */
export function schemaMinBalance (uints, byteSlices) {
  return BigInt(uints) * SCHEMA_COST.perUint + BigInt(byteSlices) * SCHEMA_COST.perByteSlice
}

/**
 * Tracks an account's footprint as transactions are prepared, so the wallet can refuse a transfer
 * that would push the sender below its minimum balance.
 */
export class MinBalanceTracker {
  /**
   * Starts tracking from a known footprint.
   *
   * @param {{ assetCount: number, appOptIns: number }} [footprint] - The account's current holdings (default: an empty footprint).
   * @param {MinBalanceSchedule} [schedule] - The protocol amounts to apply.
   */
  constructor (footprint = EMPTY_FOOTPRINT, schedule = MIN_BALANCE_SCHEDULE) {
    /**
     * The holdings counted so far, including pending opt-ins.
     *
     * @protected
     * @type {AccountFootprint}
     */
    this._footprint = { ...footprint }

    /** @private */
    this._schedule = schedule

    /**
     * The algo balance last reported for the account; unknown until {@link setBalance} is called.
     *
     * @protected
     * @type {bigint | undefined}
     */
    this._balance = undefined

    /**
     * The breakdown computed by the last call to {@link getBreakdown}, reused until the footprint changes.
     *
     * @protected
     * @type {SpendableBreakdown | undefined}
     */
    this._breakdown = undefined

    /**
     * The address whose holdings are being tracked, recorded once the first balance arrives.
     *
     * @protected
     * @type {string | undefined}
     */
    this._owner = undefined
  }

  /**
   * Records the latest algo balance of the account.
   *
   * @param {string} owner - The account address the balance belongs to.
   * @param {bigint} balance - The balance in microalgos.
   * @returns {void} Returns once the balance is stored and the cached breakdown is discarded.
   */
  setBalance (owner, balance) {
    this._owner = owner
    this._balance = balance
    this._breakdown = undefined
  }

  /**
   * Registers an asset opt-in that has been prepared but not yet confirmed by the network.
   *
   * @returns {void} Returns after the asset count is raised by one.
   */
  addAssetOptIn () {
    this._footprint.assetCount++
    this._breakdown = undefined
  }

  /**
   * Splits the account balance into locked and spendable parts.
   *
   * @returns {SpendableBreakdown} The locked minimum and what remains available to the owner.
   */
  getBreakdown () {
    if (!this._breakdown) {
      const balance = this._balance ?? 0n
      const locked = computeMinBalance(this._footprint, this._schedule)
      this._breakdown = { balance, locked, spendable: balance > locked ? balance - locked : 0n }
    }

    return this._breakdown
  }
}
