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

import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519'

import { Transaction } from '@mysten/sui/transactions'

import { MIN_GAS_BUDGET, SUI_COIN_TYPE } from './constants.js'
import { InsufficientCoinBalanceError } from './errors.js'

import GasStationClient from './sponsor/gas-station-client.js'

import WalletAccountReadOnlySui from './wallet-account-read-only-sui.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('./wallet-account-read-only-sui.js').SuiWalletConfig} SuiWalletConfig */
/** @typedef {import('./sponsor/gas-station-client.js').BundlerUrlList} BundlerUrlList */
/** @typedef {import('./sponsor/gas-station-client.js').UserOperationReceipt} UserOperationReceipt */
/** @typedef {import('./zklogin/zklogin-signer.js').TypedDataSignature} TypedDataSignature */
/** @typedef {import('./utils/coins.js').OnChainObjectRef} OnChainObjectRef */

/**
 * The options for moving an owned object, such as an NFT, to another address.
 *
 * @typedef {Object} ObjectTransferOptions
 * @property {OnChainObjectRef} object - The reference of the object that changes owner.
 * @property {string} recipient - The address that becomes the new owner.
 */

/**
 * The extra settings of a signing account on top of the read-only ones.
 *
 * @typedef {Object} SuiSigningConfig
 * @property {BundlerUrlList} [sponsors] - Gas stations that may pay for this account's transactions.
 * @property {boolean} [preferSponsor] - Whether transfers try a sponsor before paying gas from the account's own coins.
 */

/**
 * A Sui account that holds an ed25519 key and can sign and send transactions, optionally with a gas sponsor.
 *
 * @implements {IWalletAccount<TypedDataSignature>}
 */
export default class WalletAccountSui extends WalletAccountReadOnlySui {
  /**
   * Creates a signing account from a 32-byte ed25519 secret key.
   *
   * @param {Uint8Array} secretKey - The private key that controls the account.
   * @param {SuiWalletConfig & SuiSigningConfig} [config] - The network, routing, gas and sponsor settings.
   */
  constructor (secretKey, config = {}) {
    const keypair = Ed25519Keypair.fromSecretKey(secretKey)

    super(keypair.toSuiAddress(), config)

    /** @private */
    this._keypair = keypair

    /**
     * The client for the gas stations listed in the configuration, created lazily.
     *
     * @protected
     * @type {GasStationClient | undefined}
     */
    this._gasStation = undefined
  }

  /**
   * Signs a personal message with the account's key, using the PersonalMessage intent.
   *
   * @param {string} message - The UTF-8 text to sign.
   * @returns {Promise<string>} The serialized signature, including scheme flag and public key.
   */
  async sign (message) {
    const { signature } = await this._keypair.signPersonalMessage(new TextEncoder().encode(message))

    return signature
  }

  /**
   * Signs already built transaction bytes, keeping the intent scope next to the signature.
   *
   * @param {Uint8Array} txBytes - The BCS bytes of the full transaction data, gas included.
   * @returns {Promise<TypedDataSignature>} The signature and the TransactionData intent it was produced for.
   */
  async signTransactionBytes (txBytes) {
    const { signature } = await this._keypair.signTransaction(txBytes)

    return { signature, intent: { scope: 'TransactionData', bytes: txBytes } }
  }

  /**
   * Sends SUI to a recipient, paying gas from the account's own coins.
   *
   * @param {string} recipient - The address that receives the SUI.
   * @param {bigint} amount - How much to send, in MIST.
   * @param {bigint} [gasBudget] - The most MIST the transaction may spend on gas (default: 5_000_000n).
   * @returns {Promise<TransactionResult>} The transaction digest and the gas actually paid.
   */
  async sendSui (recipient, amount, gasBudget = 5_000_000n) {
    const tx = new Transaction()
    const [coin] = tx.splitCoins(tx.gas, [amount])
    tx.transferObjects([coin], recipient)
    tx.setGasBudget(gasBudget < MIN_GAS_BUDGET ? MIN_GAS_BUDGET : gasBudget)

    return await this._signAndExecute(tx)
  }

  /**
   * Moves an owned object to a new owner.
   *
   * @param {ObjectTransferOptions} options - The object reference and the address that receives it.
   * @param {boolean} [waitForCheckpoint] - Whether to wait until the transaction is included in a checkpoint (default: false).
   * @returns {Promise<TransactionResult>} The digest of the transfer and the gas it cost.
   */
  async transferObject (options, waitForCheckpoint = false) {
    const tx = new Transaction()
    tx.transferObjects([tx.objectRef(options.object)], options.recipient)

    const result = await this._signAndExecute(tx)

    if (waitForCheckpoint) {
      await this._client.waitForTransaction({ digest: result.hash })
    }

    return result
  }

  /**
   * Sends SUI with a gas station paying the fee, so the account needs no SUI for gas.
   *
   * @param {string} recipient - The address that receives the SUI.
   * @param {bigint} amount - How much to send, in MIST, taken from the account's own coins.
   * @param {string | null} [reservationTag] - A label forwarded to the gas station to group sponsored requests (default: null).
   * @returns {Promise<UserOperationReceipt>} The sponsored transaction's digest, final status and gas paid by the sponsor.
   * @throws {InsufficientCoinBalanceError} If the account owns no SUI coin to split the amount from.
   * @throws {SponsorRejectedError} If every configured gas station declines the request.
   */
  async sendSponsored (recipient, amount, reservationTag = null) {
    const [source] = await this.getCoins()

    if (!source) {
      throw new InsufficientCoinBalanceError(SUI_COIN_TYPE, amount)
    }

    const tx = new Transaction()
    const [coin] = tx.splitCoins(tx.object(source.ref.objectId), [amount])
    tx.transferObjects([coin], recipient)

    const kindBytes = await tx.build({ client: this._client, onlyTransactionKind: true })
    const station = this._getGasStation()

    const sponsorship = await station.sponsor({
      sender: await this.getAddress(),
      transactionKindBytes: Buffer.from(kindBytes).toString('base64'),
      gasBudget: this._config.gasBudget,
      tag: reservationTag
    })

    const { signature } = await this.signTransactionBytes(Buffer.from(sponsorship.txBytes, 'base64'))

    return await station.execute(sponsorship, signature)
  }

  /**
   * Returns the gas station client, creating it on first use.
   *
   * @protected
   * @returns {GasStationClient} The client bound to the sponsors listed in the configuration.
   */
  _getGasStation () {
    this._gasStation ??= new GasStationClient(this._config.sponsors)

    return this._gasStation
  }

  /**
   * Builds, signs and executes a transaction that pays its own gas.
   *
   * @protected
   * @param {Transaction} tx - The transaction block to send, with its commands already added.
   * @returns {Promise<TransactionResult>} The digest of the executed transaction and the net gas paid.
   */
  async _signAndExecute (tx) {
    tx.setSenderIfNotSet(await this.getAddress())

    const response = await this._client.signAndExecuteTransaction({
      signer: this._keypair,
      transaction: tx,
      options: { showEffects: true }
    })

    const { computationCost, storageCost, storageRebate } = response.effects.gasUsed

    return { hash: response.digest, fee: BigInt(computationCost) + BigInt(storageCost) - BigInt(storageRebate) }
  }

  /**
   * Erases the private key from memory.
   */
  dispose () {
    this._keypair = undefined
  }
}
