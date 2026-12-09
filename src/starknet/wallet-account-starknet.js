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

import { Account, CallData, ec, num } from 'starknet'

import WalletAccountReadOnlyStarknet from './wallet-account-read-only-starknet.js'

import { PaymasterClient } from './paymaster/paymaster-client.js'

import { InsufficientFeeBalanceError, SignerDisposedError } from './errors.js'

/** @typedef {import('starknet').TypedData} TypedData */
/** @typedef {import('starknet').Call} StarknetCall */
/** @typedef {import('starknet').Invocation} StarknetInvocation */
/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet').TransferOptions} TransferOptions */
/** @typedef {import('./types.js').StarknetWalletConfig} StarknetWalletConfig */
/** @typedef {import('./types.js').UserOperationReceipt} UserOperationReceipt */
/** @typedef {import('./types.js').SponsoredUserOperation} SponsoredUserOperation */

/**
 * The key material derived for a single starknet account.
 *
 * @typedef {Object} StarknetKeyPair
 * @property {Uint8Array} privateKey - The stark curve private key.
 * @property {string} publicKey - The matching public key, used as the account's signer felt.
 */

/**
 * A signed SNIP-12 payload ready to be relayed by a third party.
 *
 * @typedef {Object} SignedTypedDataEnvelope
 * @property {TypedData} payload - The typed document that was signed.
 * @property {string[]} signature - The r and s felts of the stark signature.
 * @property {string} signer - The account address that produced the signature.
 */

/**
 * A full starknet account able to sign invoke transactions, typed data and paymaster requests.
 *
 * @implements {IWalletAccount<StarknetInvocation>}
 */
export default class WalletAccountStarknet extends WalletAccountReadOnlyStarknet {
  /**
   * Creates an account from an already derived stark key pair.
   *
   * @param {StarknetKeyPair} keyPair - The keys that control the account contract.
   * @param {string} address - The counterfactual or deployed address of the account.
   * @param {StarknetWalletConfig} [config] - Settings for the rpc provider and the paymaster.
   */
  constructor (keyPair, address, config = {}) {
    super(address, config)

    /** @private */
    this._keyPair = keyPair

    /** @private */
    this._account = new Account(this._rpc, address, keyPair.privateKey)

    /**
     * The client used to sponsor user operations, if a paymaster is configured.
     *
     * @protected
     * @type {PaymasterClient | undefined}
     */
    this._paymaster = undefined
  }

  /**
   * The stark public key that the account contract checks signatures against.
   *
   * @type {string}
   */
  get publicKey () {
    return this._keyPair.publicKey
  }

  /**
   * Signs an arbitrary message by wrapping it in the wallet's default SNIP-12 domain.
   *
   * @param {string} message - The utf-8 text to sign.
   * @param {string} [domainName] - The application name placed in the typed data domain (default: 'wdk').
   * @returns {Promise<string>} The signature felts joined as a comma separated hex string.
   */
  async sign (message, domainName = 'wdk') {
    const signature = await this._account.signMessage({
      domain: { name: domainName, version: '1', chainId: await this._rpc.getChainId() },
      types: { Message: [{ name: 'text', type: 'shortstring' }] },
      primaryType: 'Message',
      message: { text: message }
    })

    return signature.join(',')
  }

  /**
   * Signs a SNIP-12 document and packs the result for off-chain relaying.
   *
   * @param {TypedData} typedData - The structured payload, including its domain and types.
   * @returns {Promise<SignedTypedDataEnvelope>} The payload, the signature felts and the signer address bundled together.
   * @throws {SignerDisposedError} If the key pair was already wiped from memory.
   */
  async signTypedData (typedData) {
    if (!this._keyPair) {
      throw new SignerDisposedError()
    }

    const signature = await this._account.signMessage(typedData)

    return { payload: typedData, signature: signature.map(s => num.toHex(s)), signer: await this.getAddress() }
  }

  /**
   * Sends one or more contract calls as a single multicall invoke transaction.
   *
   * @param {StarknetCall | StarknetCall[]} calls - The calls bundled into the invoke.
   * @param {number} [feeMultiplier] - The safety margin applied to the estimated max fee (default: 1.5).
   * @returns {Promise<TransactionResult>} The transaction hash and the max fee that was authorised.
   * @throws {SignerDisposedError} If the account was disposed before the call.
   * @throws {InsufficientFeeBalanceError} If the account cannot cover the estimated fee.
   */
  async sendTransaction (calls, feeMultiplier = 1.5) {
    if (!this._keyPair) {
      throw new SignerDisposedError()
    }

    const estimate = await this._account.estimateInvokeFee(calls)
    const maxFee = BigInt(Math.ceil(Number(estimate.overall_fee) * feeMultiplier))

    if (await this.getBalance() < maxFee) {
      throw new InsufficientFeeBalanceError(maxFee)
    }

    const { transaction_hash: hash } = await this._account.execute(calls, { maxFee })

    return { hash, fee: maxFee }
  }

  /**
   * Transfers erc-20 tokens to another starknet address.
   *
   * @param {TransferOptions} options - The token, recipient and amount of the transfer.
   * @param {boolean} [waitForAcceptance] - Whether to block until the sequencer accepts the transaction (default: true).
   * @returns {Promise<TransactionResult>} The hash and fee of the submitted transfer.
   */
  async transfer (options, waitForAcceptance = true) {
    const call = {
      contractAddress: options.token,
      entrypoint: 'transfer',
      calldata: CallData.compile({ recipient: options.recipient, amount: { low: options.amount, high: 0n } })
    }

    const result = await this.sendTransaction(call)

    if (waitForAcceptance) {
      await this.waitForTransaction(result.hash)
    }

    return result
  }

  /**
   * Submits calls through the paymaster so that the gas is paid in a sponsored or alternative token.
   *
   * @param {StarknetCall[]} calls - The calls executed by the account under the sponsored user operation.
   * @param {string | null} [gasToken] - The token used to reimburse the paymaster, or null for full sponsorship (default: null).
   * @returns {Promise<UserOperationReceipt>} The paymaster's tracking id and the final transaction hash.
   */
  async sendSponsoredTransaction (calls, gasToken = null) {
    const operation = await this._paymaster.buildUserOperation(await this.getAddress(), calls, gasToken)
    const signed = await this.signUserOperation(operation)

    return this._paymaster.executeUserOperation(signed)
  }

  /**
   * Signs the outside-execution typed data of a sponsored operation.
   *
   * @protected
   * @param {SponsoredUserOperation} operation - The operation prepared by the paymaster, still unsigned.
   * @returns {Promise<SponsoredUserOperation>} A copy of the operation with the account's signature attached.
   */
  async signUserOperation (operation) {
    const signature = await this._account.signMessage(operation.typedData)
    return { ...operation, signature: signature.map(s => num.toHex(s)) }
  }

  /**
   * Derives the deterministic address an account class would get for this key.
   *
   * @param {string} classHash - The account class to deploy.
   * @param {string} [salt] - The deployment salt; the public key is used when omitted (default: '0x0').
   * @returns {string} The counterfactual contract address.
   */
  computeAddress (classHash, salt = '0x0') {
    const s = salt === '0x0' ? this.publicKey : salt
    return ec.starkCurve.pedersen(classHash, s)
  }

  /**
   * Overwrites the private key in memory so the account can no longer sign.
   */
  dispose () {
    this._keyPair.privateKey.fill(0)
    this._keyPair = undefined
    this._account = undefined
  }
}
