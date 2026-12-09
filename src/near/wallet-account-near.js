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

import { KeyPair } from 'near-api-js'

import WalletAccountReadOnlyNear from './wallet-account-read-only-near.js'
import NonceTracker from './nonce-tracker.js'
import { InsufficientBalanceError, KeyPairDisposedError } from './errors.js'

/** @typedef {import('near-api-js').KeyPairEd25519} KeyPairEd25519 */
/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet').TransferResult} TransferResult */
/** @typedef {import('./wallet-account-read-only-near.js').NearReadOnlyConfig} NearReadOnlyConfig */

/**
 * The key material derived for a single account index.
 *
 * @typedef {Object} NearDerivedKey
 * @property {string} path - The slip-0010 derivation path the key was produced from.
 * @property {Uint8Array} secretKey - The 64-byte ed25519 secret key.
 * @property {string} publicKey - The public key in `ed25519:<base58>` form.
 */

/**
 * The block reference that a signed transaction is anchored to.
 *
 * @typedef {Object} NearBlockAnchor
 * @property {string} hash - The base58 hash of the recent block.
 * @property {number} height - The height of that block, used to decide when the anchor expires.
 */

/**
 * The fee limits that guard outgoing transactions.
 *
 * @typedef {Object} NearFeeLimits
 * @property {bigint} [transferMaxFee] - The largest fee, in yoctonear, a transfer may cost.
 * @property {bigint} [transactionMaxFee] - The largest fee, in yoctonear, a generic transaction may cost.
 */

/**
 * A transaction to one receiver that carries a deposit and at most one function call.
 *
 * @typedef {Object} NearTransaction
 * @property {string} receiverId - The account that receives the actions.
 * @property {bigint} [deposit] - The yoctonear attached to the transaction (default: 0n).
 * @property {string} [methodName] - The contract method to call, when the transaction is a function call.
 * @property {Uint8Array} [args] - The serialized arguments of the function call.
 * @property {bigint} [gas] - The prepaid gas for the function call.
 */

/**
 * The settings of a signing near account: the read-only connection plus the fee ceilings it enforces.
 *
 * @typedef {NearReadOnlyConfig & NearFeeLimits} NearWalletConfig
 */

/**
 * The price of a transaction computed from the current gas price, before signing.
 *
 * @typedef {Object} NearFeeQuote
 * @property {bigint} fee - The expected cost of the transaction, in yoctonear.
 */

/**
 * A borsh-encoded near transaction together with the ed25519 signature that authorises it.
 *
 * @typedef {Object} NearSignedTransaction
 * @property {Uint8Array} transaction - The serialized transaction that was signed.
 * @property {Uint8Array} signature - The ed25519 signature over the sha-256 hash of the serialized transaction.
 * @property {string} hash - The base58 hash that identifies the transaction on chain.
 */

/**
 * A near wallet account that can sign and broadcast transactions.
 *
 * @implements {IWalletAccount<NearSignedTransaction>}
 */
export default class WalletAccountNear extends WalletAccountReadOnlyNear {
  /**
   * Creates a signing near account from a seed and an index.
   *
   * @param {Uint8Array} seed - The bip-39 seed the account key is derived from.
   * @param {number} index - The account index in the derivation path.
   * @param {NearWalletConfig} [config] - The rpc and fee settings of the account.
   */
  constructor (seed, index, config = {}) {
    const key = WalletAccountNear._deriveKey(seed, index)

    super(WalletAccountNear._implicitAccountId(key.publicKey), config)

    /**
     * The derived key material of the account; wiped when the account is disposed.
     *
     * @protected
     * @type {NearDerivedKey | undefined}
     */
    this._derivedKey = key

    /**
     * The signer built from the derived key, created lazily on the first signature.
     *
     * @protected
     * @type {KeyPairEd25519 | undefined}
     */
    this._keyPair = undefined

    /**
     * The recent block that new transactions reference; refreshed once it gets too old.
     *
     * @protected
     * @type {NearBlockAnchor | undefined}
     */
    this._blockAnchor = undefined

    /**
     * Tracks the nonce of the access key so that back-to-back sends do not collide.
     *
     * @protected
     * @type {NonceTracker | undefined}
     */
    this._nonceTracker = undefined

    /**
     * The fee ceilings read from the configuration.
     *
     * @protected
     * @type {NearFeeLimits}
     */
    this._feeLimits = { transferMaxFee: config.transferMaxFee, transactionMaxFee: config.transactionMaxFee }

    /**
     * The gas price observed in the last fee quote, in yoctonear per gas unit.
     *
     * @protected
     * @type {bigint | undefined}
     */
    this._lastGasPrice = undefined
  }

  /**
   * The full derivation path of the account key.
   *
   * @type {string}
   */
  get path () {
    return this._derivedKey.path
  }

  /**
   * Sends near to another account.
   *
   * @param {NearTransaction} tx - The receiver, deposit and optional function call to sign.
   * @returns {Promise<TransactionResult>} The hash of the broadcast transaction and the fee it burned.
   * @throws {InsufficientBalanceError} If the liquid balance cannot cover the deposit and the fee.
   * @throws {KeyPairDisposedError} If the account has already been disposed.
   */
  async sendTransaction (tx) {
    const { available } = await this.getBalanceBreakdown()
    const { fee } = await this.quoteSendTransaction(tx)

    if (available < (tx.deposit ?? 0n) + fee) {
      throw new InsufficientBalanceError(available, (tx.deposit ?? 0n) + fee)
    }

    const signed = await this._sign(tx)
    const hash = await this._getClient().call('send_tx', { signed_tx_base64: signed, wait_until: 'INCLUDED' })

    return { hash, fee }
  }

  /**
   * Estimates the fee of a transaction without broadcasting it.
   *
   * @param {NearTransaction} tx - The transaction to price.
   * @returns {Promise<NearFeeQuote>} The expected fee in yoctonear.
   */
  async quoteSendTransaction (tx) {
    const { gas_price: gasPrice } = await this._getClient().call('gas_price', [null])
    const gas = (tx.gas ?? 0n) + 4_200_000_000_000n

    this._lastGasPrice = BigInt(gasPrice)

    return { fee: gas * this._lastGasPrice }
  }

  /**
   * Erases the key material held in memory.
   */
  dispose () {
    this._derivedKey.secretKey.fill(0)
    this._derivedKey = undefined
    this._keyPair = undefined
  }

  /**
   * Builds, signs and serializes a transaction.
   *
   * @protected
   * @param {NearTransaction} tx - The transaction to sign.
   * @returns {Promise<string>} The signed transaction encoded in base64.
   * @throws {KeyPairDisposedError} If the account has already been disposed.
   */
  async _sign (tx) {
    if (!this._derivedKey) {
      throw new KeyPairDisposedError()
    }

    this._keyPair ??= KeyPair.fromString(this._derivedKey.publicKey)
    this._nonceTracker ??= new NonceTracker(this._getClient(), await this.getAddress(), this._derivedKey.publicKey)

    const nonce = await this._nonceTracker.next()

    return this._keyPair.sign(Buffer.from(JSON.stringify({ ...tx, nonce }))).signature.toString('base64')
  }

  /** @private */
  static _deriveKey (seed, index) {
    return { path: `m/44'/397'/${index}'`, secretKey: seed.slice(0, 64), publicKey: 'ed25519:' }
  }

  /** @private */
  static _implicitAccountId (publicKey) {
    return Buffer.from(publicKey).toString('hex')
  }
}
