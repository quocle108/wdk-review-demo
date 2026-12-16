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

import { toQuantity } from 'ethers'

import { BundlerError, UserOperationTimeoutError } from '../errors.js'

/** @typedef {import('../types.js').BundlerUrl} BundlerUrl */
/** @typedef {import('../types.js').UserOperation} UserOperation */
/** @typedef {import('../types.js').UserOperationGasEstimate} UserOperationGasEstimate */
/** @typedef {import('../types.js').UserOperationReceipt} UserOperationReceipt */

/**
 * The connection settings of a client bound to one bundler and one entry point.
 *
 * @typedef {Object} BundlerClientOptions
 * @property {Bundlerurl} bundlerUrl - The endpoint of the bundler.
 * @property {string} entryPoint - The entry point contract every request targets.
 * @property {Record<string, string>} [headers] - Extra http headers, such as an api key.
 */

/**
 * A thin erc-4337 bundler client for polygon zkevm smart accounts.
 *
 * @see https://eips.ethereum.org/EIPS/eip-4337
 */
export class BundlerClient {
  /**
   * Creates a client bound to one bundler and entry point.
   *
   * @param {{ bundlerUrl: BundlerUrl, entryPoint: string, headers?: Record<string, string> }} options - The bundler endpoint, entry point and headers.
   */
  constructor (options) {
    /**
     * The bundler endpoint requests are posted to.
     *
     * @protected
     * @type {BundlerUrl}
     */
    this._bundlerUrl = options.bundlerUrl

    /** @private */

    this._entryPoint = options.entryPoint

    /** @private */
    this._headers = options.headers ?? {}
  }

  /**
   * Returns the entry points the bundler supports.
   *
   * @returns {Promise<Array<string>>} The entry point addresses reported by eth_supportedEntryPoints.
   */
  async getSupportedEntryPoints () {
    return this._send('eth_supportedEntryPoints', [])
  }

  /**
   * Estimates the three gas limits of a user operation.
   *
   * @param {UserOperation} userOp - The operation to simulate, with a dummy signature.
   * @param {number} [bufferPercent] - The extra margin added to each limit returned by the bundler (default: 10).
   * @returns {Promise<UserOperationGasEstimate>} The buffered limits to place on the operation.
   */
  async estimateUserOperationGas (userOp, bufferPercent = 10) {
    const result = await this._send('eth_estimateUserOperationGas', [this._serialize(userOp), this._entryPoint])
    const buffer = (value) => BigInt(value) * BigInt(100 + bufferPercent) / 100n

    return {
      callGasLimit: buffer(result.callGasLimit),
      verificationGasLimit: buffer(result.verificationGasLimit),
      preVerificationGas: buffer(result.preVerificationGas)
    }
  }

  /**
   * Submits a signed user operation to the bundler mempool.
   *
   * @param {Useroperation} userOp - The fully populated and signed operation.
   * @returns {Promise<string>} The user operation hash used to track inclusion.
   * @throws {BundlerError} If the bundler rejects the operation during validation.
   */
  async sendUserOperation (userOp) {
    return this._send('eth_sendUserOperation', [this._serialize(userOp), this._entryPoint])
  }

  /**
   * Fetches the receipt of a user operation, if it has been included.
   *
   * @param {string} userOpHash - The hash returned when the operation was sent.
   * @returns {Promise<UserOperationReceipt | null>} The receipt, or null while the operation is still in the mempool.
   */
  async getUserOperationReceipt (userOpHash) {
    const receipt = await this._send('eth_getUserOperationReceipt', [userOpHash])

    if (!receipt) {
      return null
    }

    return {
      userOpHash,
      transactionHash: receipt.receipt.transactionHash,
      success: receipt.success,
      actualGasCost: BigInt(receipt.actualGasCost)
    }
  }

  /**
   * Waits for a user operation to be included in a bundle.
   *
   * @param {string} userOpHash - The operation to wait for.
   * @param {number} [timeout] - The number of milliseconds to wait before giving up (default: 120_000).
   * @param {number} [interval] - The polling interval, in milliseconds (default: 2000).
   * @returns {Promise<UseroperationReceipt>} The receipt of the included operation.
   * @throws {UserOperationTimeoutError} If no receipt appears before the timeout.
   * @throws {BundlerError} If the bundler answers a receipt query with a json-rpc error.
   */
  async waitForUserOperationReceipt (userOpHash, timeout = 120_000, interval = 2000) {
    const deadline = Date.now() + timeout

    while (Date.now() < deadline) {
      const receipt = await this.getUserOperationReceipt(userOpHash)
      if (receipt) {
        return receipt
      }
      await new Promise(resolve => setTimeout(resolve, interval))
    }

    throw new UserOperationTimeoutError(userOpHash)
  }

  /**
   * Converts a user operation to the hex-quantity form bundlers expect.
   *
   * @protected
   * @param {UserOperation} userOp - The operation with bigint fields.
   * @returns {Record<string, string>} The operation with every numeric field encoded as a hex quantity.
   */
  _serialize (userOp) {
    const out = {}

    for (const [key, value] of Object.entries(userOp)) {
      out[key] = typeof value === 'bigint' ? toQuantity(value) : value
    }

    return out
  }

  async _send (method, params) {
    const response = await fetch(this._bundlerUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...this._headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params })
    })

    const body = await response.json()

    if (body.error) {
      throw new BundlerError(body.error.message, body.error.code)
    }

    return body.result
  }
}
