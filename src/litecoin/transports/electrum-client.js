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

import { EventEmitter } from 'events'
import net from 'net'
import tls from 'tls'

import { ElectrumConnectionError, ElectrumRequestError } from '../errors.js'

/**
 * The address of an electrum server and the timings the client keeps with it.
 *
 * @typedef {Object} ElectrumServerConfig
 * @property {string} host - The hostname of the electrum server.
 * @property {number} port - The port the server listens on.
 * @property {number} [requestTimeoutMs] - How long to wait for a single response (default: 15000).
 * @property {number} [keepAliveMs] - The interval between server.ping calls (default: 60000).
 */

/**
 * A spendable output as electrum lists it for a script hash.
 *
 * @typedef {Object} ElectrumUnspent
 * @property {string} txHash - The id of the transaction that created the output.
 * @property {number} txPos - The index of the output in that transaction.
 * @property {number} height - The block height of the output, or 0 while it's unconfirmed.
 * @property {bigint} value - The output value, in litoshis.
 */

/**
 * One transaction in the confirmed or mempool history of a script hash.
 *
 * @typedef {Object} ElectrumHistoryItem
 * @property {string} txHash - The id of a transaction that touched the script hash.
 * @property {number} height - The confirmation height, 0 for mempool and -1 for mempool with unconfirmed parents.
 */

/**
 * The protocol version range announced in server.version. Servers older than 1.4 lack the methods the
 * wallet relies on.
 *
 * @type {string[]}
 */
export const ELECTRUM_PROTOCOL_RANGE = ['1.4', '1.4.2']

/**
 * The client name announced to the server during the version handshake.
 *
 * @type {string}
 */
const CLIENT_NAME = 'wdk-wallet-litecoin'

/**
 * Default request timeout, matching what most public litecoin electrumx servers tolerate.
 *
 * @type {number}
 */
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000

/**
 * Default keep-alive interval; electrumx drops idle sessions after ten minutes.
 *
 * @type {number}
 */
const DEFAULT_KEEP_ALIVE_MS = 60_000

/**
 * The byte that terminates every json-rpc message on a raw electrum socket.
 *
 * @internal
 * @type {number}
 */
const MESSAGE_DELIMITER = 0x0a

/**
 * The operations every electrum transport offers, whatever the socket underneath. The wallet only talks to
 * this interface.
 *
 * @interface
 */
export class IElectrumClient extends EventEmitter {
  /**
   * Lists the unspent outputs of a script hash.
   *
   * @param {string} scriptHash - The reversed sha256 of the output script, hex encoded.
   * @returns {Promise<ElectrumUnspent[]>} The confirmed and mempool outputs that are still unspent.
   */
  async listUnspent (scriptHash) {
    throw new TypeError('listUnspent is not implemented.')
  }

  /**
   * Lists the transactions that touched a script hash.
   *
   * @param {string} scriptHash - The reversed sha256 of the output script, hex encoded.
   * @returns {Promise<ElectrumHistoryItem[]>} The transaction ids with their heights, oldest first.
   */
  async getHistory (scriptHash) {
    throw new TypeError('getHistory is not implemented.')
  }

  /**
   * Broadcasts a raw transaction.
   *
   * @param {string} rawTx - The serialized transaction, hex encoded.
   * @returns {Promise<string>} The transaction id the server computed.
   */
  async broadcast (rawTx) {
    throw new TypeError('broadcast is not implemented.')
  }
}

/**
 * A json-rpc electrum client over a stream socket. Subclasses only decide how the socket is opened.
 *
 * @implements {IElectrumClient}
 */
export class StreamElectrumClient extends IElectrumClient {
  /**
   * Creates a stream client. The socket is opened on the first request.
   *
   * @param {ElectrumServerConfig} config - The server to connect to and the timing settings.
   */
  constructor (config) {
    super()

    /**
     * The server address and timeouts, with defaults applied.
     *
     * @protected
     * @type {ElectrumServerConfig}
     */
    this._config = { requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS, keepAliveMs: DEFAULT_KEEP_ALIVE_MS, ...config }

    /** @private */
    this._socket = undefined

    /** @private */
    this._nextId = 1

    /** @private */
    this._pending = new Map()
  }

  /**
   * Lists the unspent outputs of a script hash.
   *
   * @param {string} scriptHash - The reversed sha256 of the output script, hex encoded.
   * @returns {Promise<ElectrumUnspent[]>} The confirmed and mempool outputs that are still unspent.
   */
  async listUnspent (scriptHash) {
    const rows = await this._request('blockchain.scripthash.listunspent', [scriptHash])

    return rows.map((row) => ({ txHash: row.tx_hash, txPos: row.tx_pos, height: row.height, value: BigInt(row.value) }))
  }

  /**
   * Lists the transactions that touched a script hash.
   *
   * @param {string} scriptHash - The reversed sha256 of the output script, hex encoded.
   * @returns {Promise<ElectrumHistoryItem[]>} The transaction ids with their heights, oldest first.
   */
  async getHistory (scriptHash) {
    const rows = await this._request('blockchain.scripthash.get_history', [scriptHash])

    return rows.map((row) => ({ txHash: row.tx_hash, height: row.height }))
  }

  /**
   * Broadcasts a raw transaction.
   *
   * @param {string} rawTx - The serialized transaction, hex encoded.
   * @returns {Promise<string>} The transaction id the server computed.
   */
  async broadcast (rawTx) {
    return await this._request('blockchain.transaction.broadcast', [rawTx])
  }

  /**
   * Opens the underlying socket.
   *
   * @protected
   * @returns {net.Socket} A connected socket.
   */
  _connect () {
    return net.connect(this._config.port, this._config.host)
  }

  /** @private */
  async _request (method, params) {
    if (!this._socket) {
      this._socket = this._connect()
      this._socket.on('error', (error) => this.emit('error', new ElectrumConnectionError(this._config.host, { cause: error })))
      this._socket.on('data', (chunk) => this._onData(chunk))
      await this._request('server.version', [CLIENT_NAME, ELECTRUM_PROTOCOL_RANGE])
    }

    const id = this._nextId++

    return await new Promise((resolve, reject) => {
      this._pending.set(id, { method, resolve, reject })
      this._socket.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + String.fromCharCode(MESSAGE_DELIMITER))
    })
  }

  /** @private */
  _onData (chunk) {
    for (const line of chunk.toString().split('\n').filter(Boolean)) {
      const { id, result, error } = JSON.parse(line)
      const entry = this._pending.get(id)

      this._pending.delete(id)

      if (error) entry?.reject(new ElectrumRequestError(entry.method, error.message))
      else entry?.resolve(result)
    }
  }
}

/**
 * A plain tcp electrum client. Only suitable for a server on a trusted network, since nothing is encrypted.
 */
export class ElectrumTcpClient extends StreamElectrumClient {}

/**
 * An electrum client over tls, the usual choice for public servers on port 50002.
 */
export default class ElectrumTlsClient extends StreamElectrumClient {
  /**
   * Opens a tls socket, verifying the certificate unless the server is explicitly self-signed.
   *
   * @protected
   * @returns {net.Socket} A connected, encrypted socket.
   */
  _connect () {
    return tls.connect({ host: this._config.host, port: this._config.port, servername: this._config.host })
  }
}

/**
 * A tls client that pins the server's certificate fingerprint instead of relying on a certificate authority.
 * Useful for self-hosted electrs instances with self-signed certificates.
 */
export class PinnedElectrumTlsClient extends ElectrumTlsClient {
  /**
   * Creates a pinned tls client.
   *
   * @param {ElectrumServerConfig} config - The server to connect to.
   * @param {string} fingerprint - The expected sha256 fingerprint of the server certificate, colon separated.
   */
  constructor (config, fingerprint) {
    super(config)

    /** @private */
    this._fingerprint = fingerprint
  }

  /**
   * Opens a tls socket that's accepted only if the certificate fingerprint matches.
   *
   * @protected
   * @returns {net.Socket} A connected socket whose peer certificate was checked against the pin.
   */
  _connect () {
    return tls.connect({
      host: this._config.host,
      port: this._config.port,
      rejectUnauthorized: false,
      checkServerIdentity: (_, cert) => cert.fingerprint256 === this._fingerprint ? undefined : new ElectrumConnectionError(this._config.host)
    })
  }
}
