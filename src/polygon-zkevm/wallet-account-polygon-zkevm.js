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

import { Interface, Wallet } from 'ethers'

import WalletAccountReadOnlyPolygonZkevm from './wallet-account-read-only-polygon-zkevm.js'

import { BundlerClient } from './bundler/bundler-client.js'
import { hashUserOperation } from './utils/user-operation.js'
import { FeeLimitExceededError } from './errors.js'

/** @typedef {import('ethers').HDNodeWallet} HDNodeWallet */
/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet').TransferOptions} TransferOptions */
/** @typedef {import('./types.js').PolygonZkevmWalletConfig} PolygonZkevmWalletConfig */
/** @typedef {import('./types.js').TypedDataPayload} TypedDataPayload */
/** @typedef {import('./types.js').UserOperation} UserOperation */
/** @typedef {import('./types.js').UserOperationReceipt} UserOperationReceipt */

/**
 * A plain l2 transaction sent from the externally owned account.
 *
 * @typedef {Object} TmpZkevmTransaction
 * @property {string} to - The recipient or contract being called.
 * @property {number | bigint} [value] - The amount of wei to send.
 * @property {string} [data] - The hex encoded calldata.
 * @property {number | bigint} [gasLimit] - The gas limit of the transaction.
 */

/**
 * The parts of a user operation a caller may override before it is signed.
 *
 * @typedef {Object} UserOperationOverrides
 * @property {bigint} [callGasLimit] - A fixed execution gas limit, skipping estimation.
 * @property {bigint} [maxFeePerGas] - A fixed fee cap.
 * @property {string} [paymasterAndData] - Explicit paymaster data, replacing the configured paymaster.
 */

const SMART_ACCOUNT = new Interface(['function execute(address to, uint256 value, bytes data)'])

/**
 * A polygon zkevm transaction after signing, in the form it is relayed to the trusted sequencer.
 *
 * @typedef {object} ZkevmSignedTransaction
 * @property {string} serialized - The rlp-encoded signed transaction, as a 0x-prefixed hex string.
 * @property {string} hash - The keccak-256 hash of the serialized transaction.
 * @property {string} from - The address recovered from the signature.
 */

/**
 * A polygon zkevm account that signs with a bip-44 key and can act through an erc-4337 smart account.
 *
 * @implements {IWalletAccount<ZkevmSignedTransaction>}
 */
export default class WalletAccountPolygonZkevm extends WalletAccountReadOnlyPolygonZkevm {
  /**
   * Creates a signing account from a derived hd node.
   *
   * @param {HDNodeWallet} node - The hd node holding the private key.
   * @param {PolygonZkevmWalletConfig | undefined} config - The node, bundler and fee settings.
   */
  constructor (node, config = {}) {
    super(node.address, config)

    /** @private */
    this._signer = new Wallet(node.privateKey, this._provider)

    /**
     * The bundler used for smart account operations, if one is configured.
     *
     * @protected
     * @type {BundlerClient | null}
     */
    this._bundler = null

    if (config.bundlerUrl) {
      this._bundler = new BundlerClient({ bundlerUrl: config.bundlerUrl, entryPoint: config.entryPointAddress })
    }
  }

  /**
   * Signs a personal message with the account key.
   *
   * @param {string} message - The message to sign.
   * @returns {Promise<string>} The eip-191 signature in hex.
   */
  async sign (message) {
    return this._signer.signMessage(message)
  }

  /**
   * Signs an EIP-712 document.
   *
   * @param {TypeddataPayload} typedData - The domain, types and message to sign.
   * @returns {Promise<string>} The 65-byte signature over the typed data hash.
   */
  async signTypedData (typedData) {
    return this._signer.signTypedData(typedData.domain, typedData.types, typedData.message)
  }

  /**
   * Sends a regular transaction from the externally owned account.
   *
   * @param {ZkevmTransaction} tx - The transaction to send.
   * @param {number} [confirmations] - How many l2 confirmations to wait for before resolving (default: 0).
   * @returns {Promise<TransactionResult>} The transaction hash and the fee it is expected to cost.
   * @throws {RangeError} If the number of confirmations is negative.
   * @throws {FeeLimitExceededError} If the estimated fee exceeds the configured transfer max fee.
   */
  async sendTransaction (tx, confirmations = 0) {
    if (confirmations < 0) {
      throw new RangeError('The number of confirmations cannot be negative.')
    }

    const gas = await this._signer.estimateGas(tx)
    const { gasPrice } = await this._provider.getFeeData()
    const fee = gas * gasPrice

    if (this._config.transferMaxFee !== undefined && fee > BigInt(this._config.transferMaxFee)) {
      throw new FeeLimitExceededError(fee, BigInt(this._config.transferMaxFee))
    }

    const response = await this._signer.sendTransaction({ ...tx, gasLimit: gas, gasPrice })

    if (confirmations > 0) {
      await response.wait(confirmations)
    }

    return { hash: response.hash, fee }
  }

  /**
   * Transfers erc-20 tokens from the externally owned account.
   *
   * @param {TransferOptions} options - The token, recipient and amount.
   * @returns {Promise<import('@tetherto/wdk-wallet').TransactionResult>} The hash and fee of the transfer transaction.
   */
  async transfer (options) {
    const data = new Interface(['function transfer(address to, uint256 amount)'])
      .encodeFunctionData('transfer', [options.recipient, options.amount])

    return this.sendTransaction({ to: options.token, data })
  }

  /**
   * Executes a call through the smart account, letting the bundler submit it.
   *
   * @param {ZkevmTransaction} tx - The call the smart account should perform.
   * @param {UserOperationOverrides} [overrides] - Fixed values that replace the estimated ones.
   * @param {bigint} [nonceKey] - The 192-bit nonce key that selects a parallel nonce lane (default: 0n).
   * @returns {Promise<UserOperationReceipt>} The receipt of the included user operation.
   */
  async sendUserOperation (tx, overrides = {}, nonceKey = 0n) {
    const userOp = await this.buildUserOperation(tx, overrides, nonceKey)
    userOp.signature = await this._signer.signMessage(hashUserOperation(userOp, this._config.entryPointAddress, 1101))

    const hash = await this._bundler.sendUserOperation(userOp)

    return this._bundler.waitForUserOperationReceipt(hash)
  }

  /**
   * Assembles an unsigned user operation, estimating any gas field not overridden.
   *
   * @protected
   * @param {ZkevmTransaction} tx - The call wrapped in the smart account's execute function.
   * @param {UseroperationOverrides} overrides - Values that skip estimation.
   * @param {bigint} nonceKey - The nonce lane to use.
   * @returns {Promise<UserOperation>} The populated operation, with an empty signature.
   */
  async buildUserOperation (tx, overrides, nonceKey) {
    const sender = this._config.smartAccountAddress
    const callData = SMART_ACCOUNT.encodeFunctionData('execute', [tx.to, tx.value ?? 0n, tx.data ?? '0x'])
    const { maxFeePerGas, maxPriorityFeePerGas } = await this._provider.getFeeData()

    const draft = {
      sender,
      nonce: nonceKey << 64n,
      callData,
      callGasLimit: 0n,
      verificationGasLimit: 0n,
      preVerificationGas: 0n,
      maxFeePerGas: overrides.maxFeePerGas ?? maxFeePerGas,
      maxPriorityFeePerGas,
      paymasterAndData: overrides.paymasterAndData ?? '0x',
      signature: '0x'
    }

    const gas = await this._bundler.estimateUserOperationGas(draft)

    return { ...draft, ...gas, callGasLimit: overrides.callGasLimit ?? gas.callGasLimit }
  }

  /**
   * Removes the private key from memory.
   */
  dispose () {
    this._signer = undefined
  }
}
