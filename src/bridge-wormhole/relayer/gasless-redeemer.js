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

import { Interface } from 'ethers'

import { TransferAlreadyRedeemedError } from '../errors.js'

/** @typedef {import('../types.js').OnChainMessageId} OnChainMessageId */
/** @typedef {import('../providers/wormholescan-client.js').FetchedVaa} FetchedVaa */

/**
 * The endpoint of an erc-4337 bundler on the destination chain.
 *
 * @typedef {string} BundlerUrl
 */

/**
 * An ERC-4337 operation that completes a transfer from the recipient's smart account.
 *
 * @typedef {Object} RedeemUseroperation
 * @property {string} sender - The recipient's smart account.
 * @property {bigint} nonce - The entry point nonce of the smart account.
 * @property {string} callData - The smart account call that runs completeTransfer.
 * @property {string} paymasterAndData - The sponsoring paymaster and its approval.
 * @property {string} signature - The smart account owner's signature.
 */

/**
 * The acknowledgement a bundler gives once it accepts a sponsored redeem.
 *
 * @typedef {Object} UserOperationSubmission
 * @property {string} userOpHash - The hash the bundler returned for the redeem operation.
 * @property {BundlerUrl} bundlerUrl - The bundler that accepted the operation.
 * @property {OnChainMessageId} messageId - The transfer being redeemed.
 */

/**
 * Where and through which contracts the redeemer sends sponsored completeTransfer calls.
 *
 * @typedef {Object} ResolvedGaslessRedeemerOptions
 * @property {BundlerUrl} bundlerUrl - The destination chain bundler.
 * @property {string} entryPoint - The entry point the bundler serves.
 * @property {string} tokenBridgeAddress - The token bridge on the destination chain.
 * @property {string} paymasterAndData - The paymaster section that sponsors redeem gas.
 */

const TOKEN_BRIDGE = new Interface(['function completeTransfer(bytes encodedVm)'])
const SMART_ACCOUNT = new Interface(['function execute(address to, uint256 value, bytes data)'])

/**
 * Redeems wormhole transfers into a smart account through a sponsored user operation, so the recipient needs no gas.
 */
export class GaslessRedeemer {
  /**
   * Creates a redeemer for one destination chain.
   *
   * @param {{ bundlerUrl: BundlerUrl, entryPoint: string, tokenBridgeAddress: string, paymasterAndData: string }} options - The bundler, entry point, token bridge and paymaster data.
   */
  constructor (options) {
    /**
     * The settings of the redeemer.
     *
     * @protected
     * @type {GaslessRedeemerOptions}
     */
    this._options = options

    /** @private */

    this._submitted = new Set()
  }

  /**
   * The bundler that receives the redeem operations.
   *
   * @type {BundlerUrl}
   */
  get bundlerUrl () {
    return this._options.bundlerUrl
  }

  /**
   * Builds an unsigned user operation that completes a transfer into a smart account.
   *
   * @param {string} smartAccount - The recipient smart account.
   * @param {FetchedVaa} vaa - The signed transfer VAA.
   * @param {bigint} [nonce=0n] - The entry point nonce to use.
   * @returns {RedeemUserOperation} The operation, with an empty signature.
   */
  buildRedeemOperation (smartAccount, vaa, nonce = 0n) {
    const inner = TOKEN_BRIDGE.encodeFunctionData('completeTransfer', ['0x' + Buffer.from(vaa.bytes).toString('hex')])

    return {
      sender: smartAccount,
      nonce,
      callData: SMART_ACCOUNT.encodeFunctionData('execute', [this._options.tokenBridgeAddress, 0n, inner]),
      paymasterAndData: this._options.paymasterAndData,
      signature: '0x'
    }
  }

  /**
   * Sends a signed redeem operation to the bundler.
   *
   * @param {RedeemUserOperation} userOp - The signed operation.
   * @param {OnChainMessageId} messageId - The transfer it redeems, used to block double submission.
   * @param {string} [messageKey] - A precomputed key for the transfer; derived from the message id when empty (default: '').
   * @returns {Promise<UserOperationSubmission>} The bundler's operation hash and the redeemed message.
   * @throws {TransferAlreadyRedeemedError} If this redeemer already submitted the same transfer.
   */
  async submit (userOp, messageId, messageKey = '') {
    const key = messageKey || `${messageId.emitterChain}/${messageId.emitterAddress}/${messageId.sequence}`

    if (this._submitted.has(key)) {
      throw new TransferAlreadyRedeemedError(key)
    }

    const response = await fetch(this._options.bundlerUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_sendUserOperation',
        params: [{ ...userOp, nonce: '0x' + userOp.nonce.toString(16) }, this._options.entryPoint]
      })
    })

    const { result } = await response.json()
    this._submitted.add(key)

    return { userOpHash: result, bundlerUrl: this._options.bundlerUrl, messageId }
  }

  /**
   * Forgets submitted transfers so that they can be retried.
   *
   * @param {number} [keep] How many of the most recent submissions are remembered (default: 0).
   */
  clearHistory (keep = 0) {
    const recent = [...this._submitted].slice(-keep || this._submitted.size)
    this._submitted = new Set(keep ? recent : [])
  }
}
