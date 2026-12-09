// Copyright 2024 Tether Operations Limited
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

import { derivePath } from 'ed25519-hd-key'
import { sha256 } from '@noble/hashes/sha256'

import { Keypair, TransactionBuilder, Operation, Asset } from '@stellar/stellar-sdk'

import { WalletAccountReadOnlyStellar } from './wallet-account-read-only-stellar.js'
import { BIP_44_STELLAR_PREFIX, DEFAULT_BASE_FEE, DEFAULT_TIMEOUT_SECONDS } from './constants.js'
import { ReserveViolationError } from './errors.js'
import { encodeMemo } from './utils/memo.js'

/** @typedef {import('@stellar/stellar-sdk').Transaction} StellarTransaction */

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */
/** @typedef {import('@tetherto/wdk-wallet').KeyPair} KeyPair */
/** @typedef {import('@tetherto/wdk-wallet').TransferOptions} TransferOptions */
/** @typedef {import('@tetherto/wdk-wallet').TransferResult} TransferResult */

/** @typedef {import('./wallet-account-read-only-stellar.js').StellarWalletConfig} StellarWalletConfig */
/** @typedef {import('./utils/memo.js').MemoInput} MemoInput */

/**
 * A payment of lumens that the account signs and submits on its own behalf.
 *
 * @typedef {Object} StellarPaymentOptions
 * @property {string} to - The destination G-address or muxed M-address.
 * @property {number | bigint} value - The amount to send, in stroops.
 * @property {MemoInput} [memo] - A memo to attach, which exchanges often require to credit a deposit.
 */

/**
 * The SEP-0053 prefix hashed in front of every message signed with `sign`.
 *
 * @type {string}
 * @private
 */
const SIGNED_MESSAGE_HEADER = 'Stellar Signed Message:\n'

/**
 * How many times a submission is retried after Horizon answers with a 504 timeout.
 *
 * @internal
 * @type {number}
 */
const SUBMIT_RETRY_LIMIT = 3

/**
 * A Stellar account that owns its ed25519 secret key and can sign and submit transactions.
 *
 * @implements {IWalletAccount}
 */
export default class WalletAccountStellar extends WalletAccountReadOnlyStellar {
  /**
   * Derives the account at the given index from a seed.
   *
   * @param {Uint8Array} seed - The BIP-39 seed bytes.
   * @param {number} index - The hardened account index appended to the derivation path.
   * @param {StellarWalletConfig} [config] - Network and fee settings for the account.
   */
  constructor (seed, index, config = {}) {
    const keypair = Keypair.fromRawEd25519Seed(derivePath(`${BIP_44_STELLAR_PREFIX}/${index}'`, Buffer.from(seed).toString('hex')).key)

    super(keypair.publicKey(), config)

    /** @private */

    this._keypair = keypair

    /** @private */
    this._index = index
  }

  /**
   * The derivation path of this account.
   *
   * @type {string}
   */

  get path () {
    return `${BIP_44_STELLAR_PREFIX}/${this._index}'`
  }

  /**
   * The account's key pair, with the secret seed as the private key.
   *
   * @type {KeyPair}
   */
  get keyPair () {
    return { publicKey: this._keypair.rawPublicKey(), privateKey: this._keypair.rawSecretKey() }
  }

  /**
   * Signs a message using the SEP-0053 scheme.
   *
   * @param {string} message The text to sign.
   * @returns {Promise<string>} The base64 ed25519 signature.
   */
  async sign (message) {
    const payload = Buffer.from(SIGNED_MESSAGE_HEADER + message, 'utf8')

    return this._keypair.sign(sha256(payload)).toString('base64')
  }

  /**
   * Sends lumens to another account, optionally with a memo.
   *
   * @param {StellarPaymentOptions} options - The destination, amount and memo of the payment.
   * @returns {Promise<TransferResult>} The hash of the submitted transaction and the fee it paid.
   * @throws {ReserveViolationError} If the payment would push the account under its minimum balance.
   */
  async sendTransaction (options) {
    const { spendable } = await this.getSpendableBalance()

    if (BigInt(options.value) > spendable) {
      throw new ReserveViolationError(spendable, spendable - BigInt(options.value))
    }

    const source = await this._loadAccount()
    const tx = new TransactionBuilder(source, { fee: String(DEFAULT_BASE_FEE), networkPassphrase: this._passphrase() })
      .addOperation(Operation.payment({ destination: options.to, asset: Asset.native(), amount: fromStroops(options.value) }))
      .addMemo(encodeMemo(options.memo))
      .setTimeout(DEFAULT_TIMEOUT_SECONDS)
      .build()

    tx.sign(this._keypair)

    return await this._submit(tx, SUBMIT_RETRY_LIMIT)
  }

  /**
   * Wipes the secret key from memory. The account cannot sign after this call. See [API reference](https://api.example-explorer.io/docs#tag/transactions).
   */
  dispose () {
    this._keypair = undefined
  }

  /**
   * Submits a signed envelope, retrying on gateway timeouts.
   *
   * @protected
   * @param {StellarTransaction} tx - The signed transaction envelope.
   * @param {number} attempts - How many submissions may be tried before giving up.
   * @returns {Promise<TransferResult>} The hash and fee of the accepted transaction.
   */
  async _submit (tx, attempts) {
    const result = await this._horizon.submit(tx.toXDR(), attempts)

    return { hash: result.hash, fee: BigInt(result.fee_charged) }
  }

  _passphrase () {
    return this._config.passphrase
  }
}

/**
 * Formats a stroop count as the decimal string the SDK operations expect.
 *
 * @param {number | bigint} stroops - The integer amount.
 * @returns {string} The amount with seven fractional digits.
 */
function fromStroops (stroops) {
  const s = BigInt(stroops).toString().padStart(8, '0')

  return `${s.slice(0, -7)}.${s.slice(-7)}`
}
