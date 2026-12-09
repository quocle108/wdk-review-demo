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

import { CosmosNodeUnavailableError } from '../errors.js'
import { DEFAULT_PAGE_LIMIT } from '../constants.js'

/** @typedef {import('../staking/delegation-manager.js').DelegationEntry} DelegationEntry */
/** @typedef {import('@tetherto/wdk-wallet').TransactionReceipt} TransactionReceipt */

/**
 * The connection settings of a json-over-http client for a cosmos node.
 *
 * @typedef {Object} RestClientConfig
 * @property {string} baseUrl - The url every request path is resolved against.
 * @property {number} [timeoutMs] - How long a single request may take before it's aborted (default: 8000).
 * @property {Record<string, string>} [headers] - Extra http headers sent with every request, e.g. an api key.
 */

/**
 * One entry of the bank balances an lcd node reports for an address.
 *
 * @typedef {Object} LcdBalance
 * @property {string} denom - The denomination of the coin.
 * @property {string} amount - The amount as a decimal string, since it may exceed the safe integer range.
 */

/**
 * The auth-module counters an account must sign over to produce a valid transaction.
 *
 * @typedef {Object} LcdAccountInfo
 * @property {string} accountNumber - The account number assigned by the auth module.
 * @property {string} sequence - The next sequence the account must sign with.
 */

/**
 * The request timeout applied when the configuration doesn't set one.
 *
 * @type {number}
 */
const DEFAULT_TIMEOUT_MS = 8_000

/**
 * The http status codes after which a request is worth repeating against the same node.
 *
 * @type {ReadonlySet<number>}
 */
const RETRYABLE_STATUS_CODES = new Set([429, 502, 503, 504])

/**
 * Rest routes exposed by the lcd, relative to the base url. Keeping them here makes it easy to follow an sdk
 * upgrade that moves a route.
 *
 * @internal
 * @type {Readonly<Record<string, string>>}
 */
export const LCD_ROUTES = Object.freeze({
  balances: '/cosmos/bank/v1beta1/balances',
  account: '/cosmos/auth/v1beta1/accounts',
  delegations: '/cosmos/staking/v1beta1/delegations',
  txs: '/cosmos/tx/v1beta1/txs',
  simulate: '/cosmos/tx/v1beta1/simulate',
  nodeInfo: '/cosmos/base/tendermint/v1beta1/node_info'
})

/**
 * The minimal http transport shared by every rest-based client of the package. Subclasses add routes; this
 * class only handles timeouts, headers and error mapping.
 */
export class RestClient {
  /**
   * Creates a new rest client.
   *
   * @param {RestClientConfig} config - Where to send requests and how long to wait for answers.
   */
  constructor (config) {
    /**
     * The client configuration, with defaults applied.
     *
     * @protected
     * @type {RestClientConfig}
     */
    this._config = { timeoutMs: DEFAULT_TIMEOUT_MS, ...config }
  }

  /**
   * Performs a GET request and parses the json body.
   *
   * @protected
   * @param {string} path - The route to call, relative to the base url.
   * @returns {Promise<unknown>} The decoded response body.
   * @throws {CosmosNodeUnavailableError} If the node can't be reached before the timeout.
   * @throws {CosmosNodeUnavailableError} If the node answers with a retryable status.
   */
  async _get (path) {
    let response

    try {
      response = await fetch(this._config.baseUrl + path, {
        headers: this._config.headers,
        signal: AbortSignal.timeout(this._config.timeoutMs)
      })
    } catch (error) {
      throw new CosmosNodeUnavailableError(this._config.baseUrl, { cause: error })
    }

    if (RETRYABLE_STATUS_CODES.has(response.status)) {
      throw new CosmosNodeUnavailableError(this._config.baseUrl)
    }

    return await response.json()
  }
}

/**
 * A client for the cosmos-sdk lcd (grpc-gateway) api. Every wallet account shares one instance per node.
 */
export default class LcdClient extends RestClient {
  /**
   * Returns every balance an address holds.
   *
   * @param {string} address - The bech32 address to query.
   * @returns {Promise<LcdBalance[]>} The non-zero balances, one per denomination.
   */
  async getAllBalances (address) {
    const body = await this._get(`${LCD_ROUTES.balances}/${address}?pagination.limit=${DEFAULT_PAGE_LIMIT}`)

    return body.balances
  }

  /**
   * Returns the balance of a single denomination.
   *
   * @param {string} address - The bech32 address to query.
   * @param {string} denom - The denomination to read.
   * @returns {Promise<LcdBalance>} The coin, with an amount of '0' when the address holds none.
   */
  async getBalance (address, denom) {
    const body = await this._get(`${LCD_ROUTES.balances}/${address}/by_denom?denom=${encodeURIComponent(denom)}`)

    return body.balance
  }

  /**
   * Reads the auth record needed to sign a transaction.
   *
   * @param {string} address - The bech32 address of the signer.
   * @returns {Promise<LcdAccountInfo>} The account number and current sequence.
   */
  async getAccount (address) {
    const { account } = await this._get(`${LCD_ROUTES.account}/${address}`)

    return { accountNumber: account.account_number, sequence: account.sequence }
  }

  /**
   * Lists the delegations of a delegator.
   *
   * @param {string} delegator - The bech32 address of the delegator.
   * @returns {Promise<DelegationEntry[]>} The open delegations with their share of each validator.
   */
  async getDelegations (delegator) {
    const body = await this._get(`${LCD_ROUTES.delegations}/${delegator}`)

    return body.delegation_responses
  }

  /**
   * Fetches a transaction by hash.
   *
   * @param {string} hash - The hex hash of the transaction.
   * @returns {Promise<TransactionReceipt | null>} The receipt, or null when the node hasn't indexed the hash.
   */
  async getTx (hash) {
    const body = await this._get(`${LCD_ROUTES.txs}/${hash}`)

    return body.tx_response ?? null
  }

  /**
   * Simulates a bank send and returns the gas it used.
   *
   * @param {string} from - The sender's bech32 address.
   * @param {string} to - The recipient's bech32 address.
   * @param {number | bigint} amount - The amount to simulate, in base units.
   * @returns {Promise<number>} The gas the node reports the send would consume.
   */
  async simulateSend (from, to, amount) {
    const body = await this._get(`${LCD_ROUTES.simulate}?from=${from}&to=${to}&amount=${amount}`)

    return Number(body.gas_info.gas_used)
  }
}

/**
 * A client that targets an archive node, which keeps the full history and so can answer queries at past
 * heights. It sets the 'x-cosmos-block-height' header on every request.
 */
export class ArchiveLcdClient extends LcdClient {
  /**
   * Creates an archive client pinned to a block height.
   *
   * @param {RestClientConfig} config - Where the archive node lives.
   * @param {number} height - The block height every query is evaluated at.
   */
  constructor (config, height) {
    super({ ...config, headers: { ...config.headers, 'x-cosmos-block-height': String(height) } })

    /** @private */
    this._height = height
  }

  /**
   * The block height this client reads state at.
   *
   * @type {number}
   */
  get height () {
    return this._height
  }
}
