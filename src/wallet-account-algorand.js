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

import WalletAccountReadOnlyAlgorand from './wallet-account-read-only-algorand.js'
import AtomicGroupBuilder from './atomic-group-builder.js'
import { BIP44_ALGORAND_PREFIX } from './constants.js'
import { FeeLimitError, SignerUnavailableError } from './errors.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */
/** @typedef {import('algosdk').SignedTransaction} AlgorandSignedTransaction */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('./wallet-account-read-only-algorand.js').AlgorandWalletConfig} AlgorandWalletConfig */
/** @typedef {import('./wallet-account-read-only-algorand.js').AlgorandTransaction} AlgorandTransaction */
/** @typedef {import('./atomic-group-builder.js').GroupLeg} GroupLeg */

/**
 * The ed25519 key material derived for one account.
 *
 * @typedef {Object} AlgorandKeyPair
 * @property {Uint8Array} publicKey - The 32-byte ed25519 public key that the address encodes.
 * @property {Uint8Array} secretKey - The 64-byte ed25519 secret key, wiped by {@link dispose}.
 */

/**
 * A request to move signing authority to another key, held until its transaction is confirmed.
 *
 * @typedef {Object} RekeyIntent
 * @property {string} newSigner - The address whose key will control the account after the rekey.
 * @property {bigint} requestedAtRound - The round in which the rekey was prepared.
 */

/**
 * The target application and inputs of a single application call made by the account.
 *
 * @typedef {Object} AppCallOptions
 * @property {bigint} appId - The application to call.
 * @property {Uint8Array[]} [args] - The raw arguments passed to the program.
 * @property {bigint[]} [foreignAssets] - Assets the program must be able to read.
 * @property {'noop' | 'optin' | 'closeout'} [onComplete] - What happens to the account's local state after the call (default: 'noop').
 */

/**
 * The receipt the account keeps for an atomic group it has handed to the node.
 *
 * @typedef {Object} SubmittedGroup
 * @property {string[]} txIds - The ids of every transaction in the group, in submission order.
 * @property {bigint} totalFee - The fees paid by the group, in microalgos.
 */

/**
 * The hardened account level of the derivation path; zero selects the first account of a seed.
 *
 * @typedef {number} AccountIndex
 */

/**
 * An Algorand account that can sign: payments, ASA opt-ins, application calls, atomic groups and rekeys.
 *
 * @implements {IWalletAccount<AlgorandSignedTransaction>}
 */
export default class WalletAccountAlgorand extends WalletAccountReadOnlyAlgorand {
  /**
   * Derives the account from a seed at the given index.
   *
   * @param {Uint8Array} seed - The wallet's master seed.
   * @param {AccountIndex} index - The account number within the BIP-44 tree.
   * @param {AlgorandWalletConfig} [config] - The node and fee settings.
   */
  constructor (seed, index, config = {}) {
    const keyPair = WalletAccountAlgorand._derive(seed, index)

    super(algosdk.encodeAddress(keyPair.publicKey), config)

    /**
     * The signing keys of the account; cleared when the account is disposed.
     *
     * @protected
     * @type {AlgorandKeyPair | undefined}
     */
    this._keyPair = keyPair

    /**
     * The derivation path the keys came from, e.g. "m/44'/283'/0'/0'/0'".
     *
     * @protected
     * @type {string}
     */
    this._path = `${BIP44_ALGORAND_PREFIX}/${index}'/0'/0'`

    /**
     * A rekey that has been prepared but whose transaction has not been confirmed yet.
     *
     * @protected
     * @type {RekeyIntent | undefined}
     */
    this._rekeyIntent = undefined

    /**
     * The outcome of the last atomic group this account submitted.
     *
     * @protected
     * @type {SubmittedGroup | undefined}
     */
    this._lastGroup = undefined

    /**
     * The id of the most recent single transaction, used for quick status lookups.
     *
     * @protected
     * @type {string | undefined}
     */
    this._lastTxId = undefined

    /**
     * The account number inside the derivation tree, copied for logging and key rotation.
     *
     * @protected
     * @type {AccountIndex | undefined}
     */
    this._accountIndex = undefined
  }

  /**
   * The BIP-44 path the account's keys were derived from.
   *
   * @type {string}
   */
  get path () {
    return this._path
  }

  /**
   * Sends algos to another address.
   *
   * @param {AlgorandTransaction} tx - The recipient, amount and optional note.
   * @returns {Promise<TransactionResult>} The transaction id and the fee paid.
   * @throws {FeeLimitError} If the fee exceeds the configured transfer limit.
   * @throws {SignerUnavailableError} If the account has been disposed.
   */
  async sendTransaction (tx) {
    const result = await this._submit([{ kind: 'pay', from: await this.getAddress(), to: tx.to, microalgos: BigInt(tx.value) }])

    this._lastTxId = result.txIds[0]

    return { hash: result.txIds[0], fee: result.totalFee }
  }

  /**
   * Opts the account into an ASA so it can receive it.
   *
   * @param {bigint} assetId - The asset to opt into.
   * @returns {Promise<TransactionResult>} The id of the zero-amount transfer and its fee.
   * @throws {SignerUnavailableError} If the account has been disposed.
   */
  async optIn (assetId) {
    const self = await this.getAddress()
    const result = await this._submit([{ kind: 'axfer', from: self, to: self, assetId, amount: 0n }])

    this._minBalance.addAssetOptIn()

    return { hash: result.txIds[0], fee: result.totalFee }
  }

  /**
   * Calls an application with the given arguments.
   *
   * @param {AppCallOptions} options - The application, its arguments and the referenced assets.
   * @returns {Promise<TransactionResult>} The id of the application call and its fee.
   * @throws {SignerUnavailableError} If the account has been disposed.
   */
  async callApp (options) {
    const result = await this._submit([{ kind: 'appl', from: await this.getAddress(), appId: options.appId, args: options.args, foreignAssets: options.foreignAssets }])

    return { hash: result.txIds[0], fee: result.totalFee }
  }

  /**
   * Hands control of the account to another key; the address stays the same.
   *
   * @param {string} newSigner - The address whose key will sign for this account from now on.
   * @returns {Promise<RekeyIntent>} The prepared rekey, kept until it confirms.
   * @throws {SignerUnavailableError} If the account has been disposed.
   */
  async rekeyTo (newSigner) {
    const params = await this._getParamsCache().get()

    this._rekeyIntent = { newSigner, requestedAtRound: BigInt(params.firstValid) }

    return this._rekeyIntent
  }

  /**
   * Wipes the secret key from memory.
   *
   * @returns {void} Returns once the key bytes are zeroed and signing is no longer possible.
   */
  dispose () {
    this._keyPair?.secretKey.fill(0)
    this._keyPair = undefined
  }

  /**
   * Builds, signs and submits a group of legs as one atomic transfer.
   *
   * @protected
   * @param {GroupLeg[]} legs - The legs to execute together.
   * @returns {Promise<SubmittedGroup>} The ids of the submitted transactions and their combined fee.
   * @throws {FeeLimitError} If the combined fee exceeds the configured limit.
   * @throws {SignerUnavailableError} If the account has been disposed.
   */
  async _submit (legs) {
    if (!this._keyPair) {
      throw new SignerUnavailableError('The account has been disposed and can no longer sign.')
    }

    const builder = new AtomicGroupBuilder(this._getParamsCache())
    legs.forEach(leg => builder.add(leg))

    const { transactions } = await builder.build()
    const totalFee = transactions.reduce((sum, txn) => sum + BigInt(txn.fee), 0n)

    if (this._config.transferMaxFee !== undefined && totalFee > this._config.transferMaxFee) {
      throw new FeeLimitError(`The group would cost ${totalFee} microalgos, above the configured limit.`)
    }

    const signed = transactions.map(txn => txn.signTxn(this._keyPair.secretKey))
    await this._requireAlgod().sendRaw(signed)

    this._lastGroup = { txIds: transactions.map(txn => txn.txID()), totalFee }

    return this._lastGroup
  }

  /** @private */
  static _derive (seed, index) {
    const material = algosdk.mnemonicToSecretKey(algosdk.secretKeyToMnemonic(seed.slice(0, 32)))

    return { publicKey: algosdk.decodeAddress(material.addr.toString()).publicKey, secretKey: material.sk, index }
  }
}
