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

import WalletAccountReadOnlyLitecoin from './wallet-account-read-only-litecoin.js'
import { Bip84Signer } from './signers/psbt-signer.js'
import { selectCoins } from './utils/coin-selection.js'
import { BIP84_LTC_PATH_PREFIX, DUST_LIMITS, RBF_SEQUENCE } from './constants.js'
import { DustOutputError } from './errors.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */
/** @typedef {import('@tetherto/wdk-wallet').KeyPair} KeyPair */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('./wallet-account-read-only-litecoin.js').LitecoinWalletConfig} LitecoinWalletConfig */
/** @typedef {import('./wallet-account-read-only-litecoin.js').LitecoinTransaction} LitecoinTransaction */

/**
 * The relative path used by the seed constructor when the caller passes none: first account, receive chain,
 * first address.
 *
 * @type {string}
 */
const DEFAULT_RELATIVE_PATH = "0'/0/0"

/**
 * Whether new transactions signal replace-by-fee. Litecoin core relays rbf transactions by default, and
 * signalling lets a stuck payment be bumped later.
 *
 * @internal
 * @type {boolean}
 */
const SIGNAL_RBF = true

/**
 * A fully witnessed litecoin transaction, serialized and ready to be relayed.
 *
 * @typedef {Object} LitecoinSignedTransaction
 * @property {string} hex - The raw transaction in segwit serialization, hex encoded.
 * @property {string} txid - The id of the transaction, computed without the witness data.
 * @property {number} vsize - The virtual size in vbytes, which the fee rate is applied to.
 */

/**
 * A litecoin account that holds a native segwit key and can sign and broadcast sends.
 *
 * @implements {IWalletAccount<LitecoinSignedTransaction>}
 */
export default class WalletAccountLitecoin extends WalletAccountReadOnlyLitecoin {
  /**
   * Derives an account from a seed.
   *
   * @param {string | Uint8Array} seed - The bip-39 mnemonic or the raw seed bytes.
   * @param {string} [path] - The path relative to "m/84'/2'" (default: "0'/0/0").
   * @param {LitecoinWalletConfig} [config] - The network and electrum server to use.
   */
  constructor (seed, path = DEFAULT_RELATIVE_PATH, config = {}) {
    const signer = Bip84Signer.fromSeed(seed, `${BIP84_LTC_PATH_PREFIX}/${path}`)

    super(signer.address, config)

    /** @private */
    this._signer = signer
  }

  /**
   * The full derivation path of the account.
   *
   * @type {string}
   */
  get path () {
    return this._signer.path
  }

  /**
   * A copy of the account's key pair. Wipe the private key once it's no longer needed.
   *
   * @type {KeyPair}
   */
  get keyPair () {
    return this._signer.keyPair
  }

  /**
   * Builds, signs and broadcasts a send. Change goes back to the account's own address.
   *
   * @param {LitecoinTransaction} tx - The recipient, the amount and an optional confirmation target.
   * @returns {Promise<TransactionResult>} The transaction id and the fee it paid.
   * @throws {DustOutputError} If the amount is below the dust threshold for a segwit output.
   * @throws {InsufficientFundsError} If the unspent outputs can't cover the amount and the fee.
   */
  async sendTransaction (tx) {
    const value = BigInt(tx.value)

    if (value < DUST_LIMITS.p2wpkh) {
      throw new DustOutputError(value, DUST_LIMITS.p2wpkh)
    }

    const feeRate = await this._estimateFeeRate(tx.confirmationTarget ?? 3)
    const { inputs, change, fee } = selectCoins(await this._getUtxos(), value, feeRate)

    const raw = await this._signer.signTransaction({
      inputs: inputs.map((input) => ({ ...input, sequence: SIGNAL_RBF ? RBF_SEQUENCE : 0xffffffff })),
      outputs: [{ address: tx.to, value }, ...(change > 0n ? [{ address: this._address, value: change }] : [])]
    })

    return { hash: await this._electrum.broadcast(raw), fee }
  }

  /**
   * Signs a message with the account's key, using litecoin's signed-message prefix.
   *
   * @param {string} message - The text to sign.
   * @returns {Promise<string>} The base64 signature.
   */
  async sign (message) {
    return await this._signer.signMessage(message)
  }

  /**
   * Wipes the private key. The account can no longer sign afterwards.
   */
  dispose () {
    this._signer.dispose()
  }
}
