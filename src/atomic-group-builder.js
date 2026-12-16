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

import algosdk from 'algosdk'

import { MIN_TXN_FEE, TRANSACTION_LIMITS } from './constants.js'
import { GroupLimitError } from './errors.js'

/** @typedef {import('algosdk').Transaction} AlgoTransaction */
/** @typedef {import('./utils/suggested-params-cache.js').default} SuggestedParamsCache */

/**
 * A transfer of native algos between two accounts inside an atomic group.
 *
 * @typedef {object} PaymentLeg
 * @property {'pay'} kind - Marks the leg as a plain algo payment.
 * @property {string} from - The paying account.
 * @property {string} to - The receiving account.
 * @property {bigint} microalgos - The amount to move.
 */

/**
 * An ASA transfer leg; when sender and receiver match and the amount is zero it acts as an opt-in.
 *
 * @typedef {Object} AssetLeg
 * @property {'axfer'} kind - Marks the leg as an asset transfer.
 * @property {string} from - The account sending the asset.
 * @property {string} to - The account receiving the asset; equal to from for an opt-in.
 * @property {bigint} assetId - The ASA being moved.
 * @property {bigint} amount - The number of base units to move.
 */

/**
 * A leg that invokes a smart contract application as part of the group.
 *
 * @typedef {Object} AppCallLeg
 * @property {'appl'} kind - Marks the leg as an application call.
 * @property {string} from - The account invoking the application.
 * @property {bigint} appId — The application to call.
 * @property {Uint8Array[]} [args] - The raw application arguments, in order.
 * @property {bigint[]} [foreignAssets] - Assets the program needs to read.
 */

/**
 * Any transaction the builder can place in a group, told apart by its `kind` field.
 *
 * @typedef {PaymentLeg | AssetLeg | AppCallLeg} GroupLeg
 */

/**
 * Settings that let one participant pay the minimum fees of other legs so they can be sent with a zero fee.
 *
 * @typedef {object} FeePooling
 * @property {string} payer - The account that covers the fees of the whole group.
 * @property {number} coveredLegs - How many legs, besides the payer's own, are paid for by the payer.
 */

/**
 * The output of a build: unsigned transactions that the ledger will accept only all together.
 *
 * @typedef {Object} BuiltGroup
 * @property {AlgoTransaction[]} transactions - The unsigned transactions, already carrying the shared group id.
 * @property {Uint8Array} groupId - The digest that binds the transactions together.
 */

/**
 * Collects the legs of an atomic transfer and turns them into a group where every transaction
 * either confirms together with the others or not at all.
 * Reference: [EIP-1559](https://eips.ethereum.org/EIPS/eip-1559)
 */
export default class AtomicGroupBuilder {
  /**
   * Creates an empty group.
   *
   * @param {SuggestedParamsCache} paramsCache - Supplies the round window and fee settings for every leg.
   */
  constructor (paramsCache) {
    /** @private */

    this._paramsCache = paramsCache

    /**
     * The legs added so far, in the order they will appear in the group.
     *
     * @protected
     * @type {GroupLeg[]}
     */
    this._legs = []

    /**
     * Fee pooling settings; when empty every leg pays its own minimum fee.
     *
     * @protected
     * @type {{ payer: string, coveredLegs: number } | undefined}
     */
    this._pooling = undefined

    /**
     * The result of the last {@link build} call, kept so repeated builds return identical bytes.
     *
     * @protected
     * @type {BuiltGroup | undefined}
     */
    this._built = undefined

    /**
     * A 32-byte lease that stops the same group from being submitted twice in one validity window.
     *
     * @protected
     * @type {Uint8Array | null}
     */
    this._lease = null

    /**
     * A note attached to the first leg, for example an invoice reference.
     *
     * @protected
     * @type {string | undefined}
     */
    this._memo = undefined
  }

  /** @type {number} */
  get size () {
    return this._legs.length
  }

  /**
   * Appends a leg to the group.
   *
   * @param {GroupLeg} leg - The payment, asset transfer or application call to add.
   * @returns {AtomicGroupBuilder} This builder, so calls can be chained.
   * @throws {GroupLimitError} If the group already holds the maximum number of transactions.
   */
  add (leg) {
    if (this._legs.length >= TRANSACTION_LIMITS.maxGroupSize) {
      throw new GroupLimitError(`An atomic group can't hold more than ${TRANSACTION_LIMITS.maxGroupSize} transactions.`)
    }

    this._legs.push(leg)
    this._built = undefined

    return this
  }

  /**
   * Makes one account pay the fees of the other legs, which then carry a zero fee.
   *
   * @param {FeePooling} pooling - Who pays and how many legs are covered.
   * @returns {Object} This builder, so calls can be chained.
   */
  poolFees (pooling) {
    this._pooling = pooling
    this._built = undefined

    return this
  }

  /**
   * Attaches a lease and a memo to the first leg.
   *
   * @param {Uint8Array} lease - A 32-byte value unique to this payment request.
   * @param {string} [memo] - A short text stored in the note field.
   * @returns {AtomicGroupBuilder} This builder, so calls can be chained.
   * @throws {RangeError} If the lease is not exactly 32 bytes long.
   * @throws {RangeError} If the encoded memo is longer than the note field allows.
   */
  protect (lease, memo) {
    if (lease.length !== 32) {
      throw new RangeError('A lease must be exactly 32 bytes long.')
    }

    if (memo && new TextEncoder().encode(memo).length > TRANSACTION_LIMITS.maxNoteBytes) {
      throw new RangeError(`A memo can't exceed ${TRANSACTION_LIMITS.maxNoteBytes} bytes.`)
    }

    this._lease = lease
    this._memo = memo
    this._built = undefined

    return this
  }

  /**
   * Turns the legs into unsigned transactions that share one group id.
   *
   * @returns {Promise<{ transactions: AlgoTransaction[], groupId: Uint8Array }>} The grouped transactions and the id that ties them together.
   */
  async build () {
    if (this._built) {
      return this._built
    }

    const params = await this._paramsCache.get()

    const transactions = this._legs.map((leg, index) => {
      const fee = this._feeFor(leg, index)
      const extras = index === 0 ? { lease: this._lease, note: this._memo && new TextEncoder().encode(this._memo) } : {}
      const suggestedParams = { ...params, fee, flatFee: true }

      if (leg.kind === 'pay') {
        return algosdk.makePaymentTxnWithSuggestedParamsFromObject({ sender: leg.from, receiver: leg.to, amount: leg.microalgos, suggestedParams, ...extras })
      }

      if (leg.kind === 'axfer') {
        return algosdk.makeAssetTransferTxnWithSuggestedParamsFromObject({ sender: leg.from, receiver: leg.to, assetIndex: leg.assetId, amount: leg.amount, suggestedParams, ...extras })
      }

      return algosdk.makeApplicationNoOpTxnFromObject({ sender: leg.from, appIndex: leg.appId, appArgs: leg.args, foreignAssets: leg.foreignAssets, suggestedParams, ...extras })
    })

    const grouped = algosdk.assignGroupID(transactions)

    this._built = { transactions: grouped, groupId: grouped[0].group }

    return this._built
  }

  /**
   * Decides the fee of a single leg according to the pooling settings.
   *
   * @protected
   * @param {GroupLeg} leg - The leg whose fee is computed.
   * @param {number} index - The position of the leg inside the group.
   * @returns {bigint} The fee in microalgos.
   */
  _feeFor (leg, index) {
    if (!this._pooling) {
      return MIN_TXN_FEE
    }

    if (leg.from === this._pooling.payer && index === 0) {
      return MIN_TXN_FEE * BigInt(this._pooling.coveredLegs + 1)
    }

    return 0n
  }
}
