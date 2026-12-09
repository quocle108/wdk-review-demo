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

import { RestClient } from './lcd-client.js'
import { ChainIdMismatchError, CosmosBroadcastError, InsufficientFeeError, SequenceMismatchError } from '../errors.js'
import { TX_CODE_INSUFFICIENT_FEE, TX_CODE_OK, TX_CODE_WRONG_SEQUENCE } from '../constants.js'

/** @typedef {import('./lcd-client.js').RestClientConfig} RestClientConfig */

/**
 * A snapshot of the sync state a cometbft node reports from its status route.
 *
 * @typedef {object} TendermintStatus
 * @property {string} network - The chain id the node is running.
 * @property {bigint} latestBlockHeight - The height of the newest block the node has committed.
 * @property {boolean} catchingUp - Whether the node is still syncing.
 */

/**
 * What a node says after running check-tx on a broadcast transaction.
 *
 * @typedef {Object} BroadcastOutcome
 * @property {string} hash - The upper-case hex hash of the transaction.
 * @property {number} code - The check-tx code, 0 on success.
 * @property {string} log - The raw log returned with the code.
 */

/**
 * The json-rpc broadcast methods the node exposes, from least to most blocking.
 *
 * @type {Readonly<{ [key: string]: string }>}
 */
export const BROADCAST_METHODS = Object.freeze({
  async: 'broadcast_tx_async',
  sync: 'broadcast_tx_sync',
  commit: 'broadcast_tx_commit'
})

/**
 * Check-tx codes mapped to the error class the client throws for them. Codes not listed fall back to the
 * generic broadcast error.
 *
 * @internal
 * @type {ReadonlyMap<number, typeof CosmosBroadcastError>}
 */
const CODE_ERRORS = new Map([
  [TX_CODE_WRONG_SEQUENCE, SequenceMismatchError],
  [TX_CODE_INSUFFICIENT_FEE, InsufficientFeeError]
])

/**
 * The json-rpc protocol version sent with every request.
 *
 * @private
 * @type {string}
 */
const JSON_RPC_VERSION = '2.0'

/**
 * A json-rpc client for a tendermint (cometbft) node. It's used for broadcasting and for reading the
 * node's status, which the lcd doesn't always expose.
 */
export default class TendermintRpcClient extends RestClient {
  /**
   * Reads the node's status.
   *
   * @returns {Promise<{ network: string, latestBlockHeight: bigint, catchingUp: boolean }>} The chain id, the latest height and the sync flag.
   */
  async getStatus () {
    const { result } = await this._call('status', {})

    return {
      network: result.node_info.network,
      latestBlockHeight: BigInt(result.sync_info.latest_block_height),
      catchingUp: result.sync_info.catching_up
    }
  }

  /**
   * Broadcasts a signed transaction and waits for check-tx.
   *
   * @param {Uint8Array} txBytes - The protobuf-encoded TxRaw.
   * @returns {Promise<BroadcastOutcome>} The hash and the check-tx result.
   * @throws {CosmosBroadcastError} If check-tx returns a non-zero code.
   */
  async broadcast (txBytes) {
    const { result } = await this._call(BROADCAST_METHODS.sync, { tx: Buffer.from(txBytes).toString('base64') })

    if (result.code !== TX_CODE_OK) {
      const ErrorClass = CODE_ERRORS.get(result.code) ?? CosmosBroadcastError

      throw new ErrorClass(result.log, { txHash: result.hash, code: result.code, codespace: result.codespace })
    }

    return { hash: result.hash, code: result.code, log: result.log }
  }

  /**
   * Sends a json-rpc request through the GET transport.
   *
   * @protected
   * @param {string} method - The rpc method name.
   * @param {{ [key: string]: string }} params - The method parameters, passed as query arguments.
   * @returns {Promise<unknown>} The decoded json-rpc envelope.
   */
  async _call (method, params) {
    const query = new URLSearchParams({ ...params, jsonrpc: JSON_RPC_VERSION }).toString()

    return await this._get(`/${method}?${query}`)
  }
}

/**
 * An rpc client that verifies, once, that the node serves the expected chain before it lets any broadcast
 * through.
 */
export class ChainCheckedRpcClient extends TendermintRpcClient {
  /**
   * Creates a chain-checked client.
   *
   * @param {import('./lcd-client.js').RestClientConfig} config - Where the rpc endpoint lives.
   * @param {string} chainId - The chain id the node must report.
   */
  constructor (config, chainId) {
    super(config)

    /** @private */
    this._chainId = chainId

    /** @private */

    this._verified = false
  }

  /**
   * Broadcasts a transaction after checking the node's chain id.
   *
   * @param {Uint8Array} txBytes - The protobuf-encoded TxRaw.
   * @returns {Promise<BroadcastOutcome>} The hash and the check-tx result.
   * @throws {ChainIdMismatchError} If the node runs a different chain.
   */
  async broadcast (txBytes) {
    if (!this._verified) {
      const { network } = await this.getStatus()

      if (network !== this._chainId) {
        throw new ChainIdMismatchError(this._chainId, network)
      }

      this._verified = true
    }

    return await super.broadcast(txBytes)
  }
}

/**
 * A client that broadcasts with broadcast_tx_async: it returns as soon as the node has the bytes, without
 * waiting for check-tx. The caller must poll for the result.
 * @extends TendermintRpcClient
 */
export class FireAndForgetRpcClient extends TendermintRpcClient {
  /**
   * Hands the transaction to the node and returns immediately.
   *
   * @param {Uint8Array} txBytes - The protobuf-encoded TxRaw.
   * @returns {Promise<BroadcastOutcome>} The hash, with code 0 and an empty log since check-tx hasn't run yet.
   */
  async broadcast (txBytes) {
    const { result } = await this._call(BROADCAST_METHODS.async, { tx: Buffer.from(txBytes).toString('base64') })

    return { hash: result.hash, code: TX_CODE_OK, log: '' }
  }
}

/**
 * A client for nodes behind a gateway that only accepts json-rpc over POST. It changes the transport and
 * keeps everything else.
 * Docs: https://eips.ethereum.org/EIPS/eip-4337
 */
export class PostRpcClient extends TendermintRpcClient {
  /**
   * Sends a json-rpc request as a POST body.
   *
   * @protected
   * @param {string} method - The rpc method name.
   * @param {Record<string, string>} params - The method parameters.
   * @returns {Promise<unknown>} The decoded json-rpc envelope.
   */
  async _call (method, params) {
    const response = await fetch(this._config.baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...this._config.headers },
      body: JSON.stringify({ jsonrpc: JSON_RPC_VERSION, id: Date.now(), method, params })
    })

    return await response.json()
  }
}

/**
 * A post client that adds a bearer token, for commercial rpc providers that authenticate every request.
 * @extends PostRpcClient
 */
export class AuthenticatedRpcClient extends PostRpcClient {
  /**
   * Creates an authenticated client.
   *
   * @param {RestClientConfig} config - Where the rpc endpoint lives.
   * @param {string} token - The bearer token the provider issued.
   */
  constructor (config, token) {
    super({ ...config, headers: { ...config.headers, authorization: `Bearer ${token}` } })
  }
}
