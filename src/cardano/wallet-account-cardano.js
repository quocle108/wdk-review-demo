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

import WalletAccountReadOnlyCardano from './wallet-account-read-only-cardano.js'
import UtxoSelector from './utils/utxo-selector.js'
import FeeCalculator from './utils/fee-calculator.js'
import { KeyMaterialDisposedError, FeeLimitExceededError } from './errors.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet').TransferResult} TransferResult */
/** @typedef {import('./wallet-account-read-only-cardano.js').CardanoReadOnlyConfig} CardanoReadOnlyConfig */
/** @typedef {import('./utils/utxo-selector.js').CoinSelection} CoinSelection */

/**
 * The cip-1852 keys of one account.
 *
 * @typedef {object} CardanoAccountKeys
 * @property {Uint8Array} paymentKey - The extended private key at role 0, index 0.
 * @property {Uint8Array} stakeKey - The extended private key at role 2, index 0.
 * @property {string} accountPath - The hardened account path, e.g. `m/1852'/1815'/0'`.
 */

/**
 * A transaction body ready to be signed.
 *
 * @typedef {Object} DraftTransaction
 * @property {CoinSelection} selection - The inputs and change chosen for the transaction.
 * @property {bigint} fee - The fee written into the body, in lovelace.
 * @property {number} ttl - The slot after which the transaction becomes invalid.
 */

/**
 * The outcome of the last submitted transaction.
 *
 * @typedef {Object} InternalSubmissionRecord
 * @property {string} hash - The transaction hash.
 * @property {number} submittedAtSlot - The slot of the chain tip at submission.
 * @property {string[]} spentInputs - The `txHash#index` references of the inputs it consumed.
 */

/**
 * A plain ada payment from the account to a single bech32 address.
 *
 * @typedef {Object} CardanoTransfer
 * @property {string} to - The bech32 address of the receiver.
 * @property {bigint} lovelace - The ada to send, in lovelace.
 * @property {number} [ttlSlots] - How many slots the transaction stays valid for (default: 7200).
 */

/**
 * The settings of a signing cardano account, which adds a fee ceiling to the read-only settings.
 *
 * @typedef {Object} CardanoWalletConfig
 * @property {import('./wallet-account-read-only-cardano.js').CardanoReadOnlyConfig['provider']} provider - The blockfrost project settings.
 * @property {'mainnet' | 'preprod' | 'preview'} [network] - The cardano network whose address prefix and protocol parameters the account uses (default: 'mainnet').
 * @property {bigint} [transferMaxFee] - The largest fee, in lovelace, a transfer may pay.
 */

/**
 * A transaction body paired with the vkey witnesses that authorise spending its inputs.
 *
 * @typedef {Object} CardanoSignedTransaction
 * @property {Uint8Array} body - The cbor-encoded transaction body that was signed.
 * @property {Uint8Array[]} witnesses - One ed25519 vkey witness per distinct payment credential among the inputs.
 * @property {string} hash - The blake2b-256 hash of the body, which becomes the transaction id.
 */

/**
 * A cardano wallet account that can sign and submit transactions.
 *
 * @implements {IWalletAccount}
 */
export default class WalletAccountCardano extends WalletAccountReadOnlyCardano {
  /**
   * Creates a signing account from an account key set.
   *
   * @param {CardanoAccountKeys} keys - The payment and stake keys of the account.
   * @param {string} address - The base address built from the two keys.
   * @param {CardanoWalletConfig} config - The provider, network and fee settings.
   */
  constructor (keys, address, config) {
    super(address, config)

    /**
     * The payment and stake keys; wiped and set to undefined on dispose.
     *
     * @protected
     * @type {{ paymentKey: Uint8Array, stakeKey: Uint8Array, accountPath: string } | undefined}
     */
    this._keys = keys

    /**
     * The fee calculator, built when the first transaction is drafted.
     *
     * @protected
     * @type {FeeCalculator | undefined}
     */
    this._feeCalculator = undefined

    /**
     * @protected
     * @type {DraftTransaction | undefined}
     */
    this._draft = undefined

    /**
     * The last transaction this account submitted, used to hide its inputs from the next selection.
     *
     * @protected
     * @type {SubmissionRecord | undefined}
     */
    this._lastSubmission = undefined

    /**
     * The fee ceiling for transfers, in lovelace.
     *
     * @protected
     * @type {bigint | undefined}
     */

    this._transferMaxFee = config.transferMaxFee
  }

  /**
   * The account derivation path.
   *
   * @type {string}
   */
  get path () {
    return this._keys.accountPath
  }

  /**
   * Quotes the fee of an ada transfer.
   *
   * @param {Object} transfer - The receiver and amount.
   * @returns {Promise<bigint>} The fee, in lovelace, the transfer would pay.
   */
  async quoteTransfer (transfer) {
    const draft = await this._buildDraft(transfer)

    return draft.fee
  }

  /**
   * Signs and submits an ada transfer.
   *
   * @param {CardanoTransfer} transfer - The receiver and amount.
   * @returns {Promise<TransferResult>} The hash and fee of the submitted transaction.
   * @throws {FeeLimitExceededError} If the fee is above the configured ceiling.
   * @throws {KeyMaterialDisposedError} If the account has been disposed.
   */
  async transfer (transfer) {
    if (!this._keys) {
      throw new KeyMaterialDisposedError()
    }

    const draft = this._draft ?? await this._buildDraft(transfer)

    if (this._transferMaxFee !== undefined && draft.fee > this._transferMaxFee) {
      throw new FeeLimitExceededError(draft.fee, this._transferMaxFee)
    }

    const hash = await this._getProvider().submit(new Uint8Array())

    this._lastSubmission = {
      hash,
      submittedAtSlot: this._scanTip.slot,
      spentInputs: draft.selection.inputs.map((u) => `${u.txHash}#${u.outputIndex}`)
    }
    this._draft = undefined

    return { hash, fee: draft.fee }
  }

  /**
   * Wipes the private keys from memory.
   * Docs: https://github.com/bitcoin/bips/blob/master/bip-0032.mediawiki
   */
  dispose () {
    this._keys?.paymentKey.fill(0)
    this._keys?.stakeKey.fill(0)
    this._keys = undefined
  }

  /**
   * Selects inputs and computes the fee of a transfer.
   *
   * @protected
   * @param {CardanoTransfer} transfer - The receiver and amount.
   * @param {number} [ttlSlots] - The validity window in slots (default: 7200).
   * @returns {Promise<DraftTransaction>} The inputs, fee and expiry slot of the transaction.
   */
  async _buildDraft (transfer, ttlSlots = 7200) {
    await this._scan()

    const spent = new Set(this._lastSubmission?.spentInputs ?? [])
    const utxos = this._utxos.filter((u) => !spent.has(`${u.txHash}#${u.outputIndex}`))
    const params = await this._getParameters().get(this._scanTip.slot)

    this._feeCalculator ??= new FeeCalculator(params)

    const fee = this._feeCalculator.estimate(2, 2)
    const selection = new UtxoSelector(utxos).select({ lovelace: transfer.lovelace, feeEstimate: fee, minChange: 1_000_000n })

    this._draft = { selection, fee, ttl: this._scanTip.slot + (transfer.ttlSlots ?? ttlSlots) }

    return this._draft
  }
}
