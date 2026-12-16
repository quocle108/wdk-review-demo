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

import WalletAccountReadOnlyCosmos from './wallet-account-read-only-cosmos.js'
import { DirectSigner } from './signers/direct-signer.js'
import { buildIbcTransfer } from './ibc/ibc-transfer-builder.js'
import { COSMOS_DERIVATION_PATH_PREFIX, MAX_MEMO_LENGTH, MSG_TYPE_URLS } from './constants.js'
import { MemoTooLongError } from './errors.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */
/** @typedef {import('@tetherto/wdk-wallet').KeyPair} KeyPair */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('./wallet-account-read-only-cosmos.js').CosmosWalletConfig} CosmosWalletConfig */
/** @typedef {import('./wallet-account-read-only-cosmos.js').CosmosTransaction} CosmosTransaction */
/** @typedef {import('./ibc/ibc-transfer-builder.js').IbcTransferOptions} IbcTransferOptions */
/** @typedef {import('./signers/direct-signer.js').SignedTxBytes} SignedTxBytes */

/**
 * The account index used by the seed constructor when the caller doesn't pass a derivation path.
 *
 * @type {string}
 */
const DEFAULT_ACCOUNT_PATH = "0'/0/0"

/**
 * Text encoder reused for memo length checks, so that every call measures utf-8 bytes rather than
 * javascript string length.
 *
 * @private
 * @type {TextEncoder}
 */
const MEMO_ENCODER = new TextEncoder()

/**
 * A cosmos account that holds a private key and can sign and broadcast bank sends, delegations and ibc
 * transfers.
 *
 * @implements {IWalletAccount<SignedTxBytes>}
 */
export default class WalletAccountCosmos extends WalletAccountReadOnlyCosmos {
  /**
   * Derives a cosmos account from a bip-39 seed.
   *
   * @param {string | Uint8Array} seed - The mnemonic phrase or the raw seed bytes.
   * @param {string} [path="0'/0/0"] - The account part of the derivation path, appended to "m/44'/118'".
   * @param {CosmosWalletConfig} [config] - How to reach the chain the account lives on.
   */
  constructor (seed, path = DEFAULT_ACCOUNT_PATH, config) {
    const signer = DirectSigner.fromSeed(seed, `${COSMOS_DERIVATION_PATH_PREFIX}/${path}`)

    super(signer.address, config)

    /** @private */
    this._signer = signer
  }

  /** @type {string} */
  get path () {
    return this._signer.path
  }

  /**
   * The account's secp256k1 key pair. The private key is a copy; wipe it after use.
   *
   * @type {KeyPair}
   */
  get keyPair () {
    return this._signer.keyPair
  }

  /**
   * Signs and broadcasts a bank send.
   *
   * @param {import("./wallet-account-read-only-cosmos.js").CosmosTransaction} tx - The recipient, amount and optional memo.
   * @returns {Promise<TransactionResult>} The hash of the broadcast transaction and the fee it paid.
   * @throws {MemoTooLongError} If the memo is longer than the chain allows.
   */
  async sendTransaction (tx) {
    this._assertMemo(tx.memo)

    const msg = {
      typeUrl: MSG_TYPE_URLS.send,
      value: { fromAddress: this._signer.address, toAddress: tx.to, amount: [{ denom: this._config.feeDenom, amount: String(tx.value) }] }
    }

    return await this._signAndBroadcast([msg], tx.memo)
  }

  /**
   * Sends tokens to another chain over ibc.
   *
   * @param {IbcTransferOptions} options - The channel, receiver and amount of the transfer.
   * @returns {Promise<TransactionResult>} The hash of the source-chain transaction and the fee it paid.
   */
  async transferIbc (options) {
    const msg = buildIbcTransfer(this._signer.address, options)

    return await this._signAndBroadcast([msg], options.memo)
  }

  /**
   * Wipes the private key from memory. The account can't sign after this call (see [BIP-84](https://github.com/bitcoin/bips/blob/master/bip-0084.mediawiki)).
   */
  dispose () {
    this._signer.dispose()
  }

  /** @private */
  _assertMemo (memo = '') {
    const length = MEMO_ENCODER.encode(memo).length

    if (length > MAX_MEMO_LENGTH) {
      throw new MemoTooLongError(length, MAX_MEMO_LENGTH)
    }
  }

  async _signAndBroadcast (msgs, memo) {
    const lcd = this._getLcd()
    const info = await lcd.getAccount(this._signer.address)
    const raw = await this._signer.sign(msgs, memo, info)

    return await lcd.broadcast(raw)
  }
}
