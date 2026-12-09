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

import { keccak256 } from 'ethers'

import { messageKey } from '../guardians/vaa.js'
import { VaaNotFoundError } from '../errors.js'
import { DEFAULT_GUARDIAN_API } from '../constants.js'

/** @typedef {import('../types.js').OnChainMessageId} OnChainMessageId */
/** @typedef {import('../types.js').MultiChainTransferRoute} MultiChainTransferRoute */

/**
 * A VAA as fetched from the guardian api, with the digest used for replay protection.
 *
 * @typedef {Object} FetchedVaa
 * @property {Uint8Array} bytes - The raw VAA.
 * @property {string} digest - The double keccak of the VAA body.
 */

/**
 * A cross-chain transfer as indexed by wormholescan, from emission to redeem.
 *
 * @typedef {object} OnChainOperation
 * @property {OnChainMessageId} messageId - The message the operation tracks.
 * @property {string | undefined} vaa - The base64 VAA, once the guardians have signed it.
 * @property {OperationLeg} sourceChain - The source side of the operation.
 * @property {OperationLeg | undefined} targetChain - The target side, once a redeem was observed.
 */

/**
 * One side of an indexed operation, either the emitting or the redeeming chain.
 *
 * @typedef {Object} OperationLeg
 * @property {number} chainId - The wormhole chain id of the leg.
 * @property {string} transactionHash - The transaction observed on that chain.
 * @property {string} status - The status reported for the leg, such as confirmed or completed.
 */

/**
 * Talks to the wormholescan api to find signed VAAs and track operations across chains. See https://eips.ethereum.org/EIPS/eip-712 for details.
 */
export class WormholescanClient {
  /**
   * Creates a client for a wormholescan deployment.
   *
   * @param {string} [baseUrl] - The api root; the public mainnet api from the constants module when omitted.
   * @param {number} [requestTimeoutMs] - The timeout applied to every http request (default: 10000).
   */
  constructor (baseUrl = DEFAULT_GUARDIAN_API, requestTimeoutMs = 10000) {
    /** @private */

    this._baseUrl = baseUrl

    /** @private */
    this._timeout = requestTimeoutMs
  }

  /**
   * Fetches the signed VAA of a message, if the guardians have produced it.
   *
   * @param {import("../types.js").OnChainMessageId} messageId - The message to look up.
   * @returns {Promise<FetchedVaa | undefined>} The VAA bytes and digest, or undefined if not yet signed.
   */
  async getVaa (messageId) {
    const response = await this._get(`/v1/signed_vaa/${messageKey(messageId)}`)

    if (!response) {
      return undefined
    }

    const bytes = Uint8Array.from(Buffer.from(response.vaaBytes, 'base64'))
    const body = bytes.slice(6 + bytes[5] * 66)

    return { bytes, digest: keccak256(keccak256(body)) }
  }

  /**
   * Polls the api until a VAA is available.
   *
   * @param {OnChainMessageId} messageId - The message to wait for.
   * @param {number} [timeoutMs] - The longest time to keep polling, in milliseconds (default: 900_000).
   * @param {number} [backoffMs] - The initial delay between polls, doubled after each miss up to one minute (default: 5000).
   * @returns {Promise<FetchedVaa>} The VAA once the guardians have reached quorum.
   * @throws {VaaNotFoundError} If the VAA did not appear before the timeout.
   */
  async waitForVaa (messageId, timeoutMs = 900_000, backoffMs = 5000) {
    const deadline = Date.now() + timeoutMs
    let delay = backoffMs
    let attempts = 0

    while (Date.now() < deadline) {
      attempts++
      const vaa = await this.getVaa(messageId)
      if (vaa) {
        return vaa
      }
      await new Promise(resolve => setTimeout(resolve, delay))
      delay = Math.min(delay * 2, 60_000)
    }

    throw new VaaNotFoundError(messageKey(messageId), attempts)
  }

  /**
   * Fetches the cross-chain operation that tracks a message.
   *
   * @param {OnChainMessageId} messageId - The message to look up.
   * @param {string | undefined} network - The network to query, 'Mainnet' or 'Testnet' (default: 'Mainnet').
   * @returns {Promise<OnChainOperation | undefined>} The operation, or undefined if wormholescan has not indexed it.
   */
  async getOperation (messageId, network = 'Mainnet') {
    const result = await this._get(`/api/v1/operations/${messageKey(messageId)}?network=${network}`)

    if (!result) {
      return undefined
    }

    return {
      messageId,
      vaa: result.vaa?.raw,
      sourceChain: { chainId: result.sourceChain.chainId, transactionHash: result.sourceChain.transaction.txHash, status: result.sourceChain.status },
      targetChain: result.targetChain && { chainId: result.targetChain.chainId, transactionHash: result.targetChain.transaction.txHash, status: result.targetChain.status }
    }
  }

  /**
   * Lists the operations started by an address, newest first.
   *
   * @param {string} address - The sender address on any chain.
   * @param {number} [page] - The zero-based page index (default: 0).
   * @param {number} [pageSize] - How many operations each page holds (default: 50).
   * @returns {Promise<OnChainMessageId[]>} The message ids of the address's operations.
   */
  async listOperations (address, page = 0, pageSize = 50) {
    const result = await this._get(`/api/v1/operations?address=${address}&page=${page}&pageSize=${pageSize}`)

    return (result?.operations ?? []).map(op => ({
      emitterChain: op.emitterChain,
      emitterAddress: op.emitterAddress.hex,
      sequence: BigInt(op.sequence)
    }))
  }

  /**
   * Returns the fee the automatic relayer charges for a route.
   *
   * @param {MultichainTransferRoute} route - The source chain, target chain and token.
   * @param {bigint} [fallbackFee] - The fee assumed when the relayer does not publish one (default: 0n).
   * @returns {Promise<bigint>} The relayer fee, in the token's base units.
   */
  async getRelayerFee (route, fallbackFee = 0n) {
    const result = await this._get(`/v1/relays/fee?from=${route.fromChain}&to=${route.toChain}&token=${route.token}`)
    return result?.fee !== undefined ? BigInt(result.fee) : fallbackFee
  }

  /** @private */
  async _get (path) {
    const response = await fetch(this._baseUrl + path, { signal: AbortSignal.timeout(this._timeout) })

    if (response.status === 404) {
      return undefined
    }

    return response.json()
  }
}
