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

import { InvalidAccountIdError } from '../errors.js'

/** @typedef {import('../providers/rpc-client.js').default} NearRpcClient */

/**
 * The parsed parts of a near account id.
 *
 * @typedef {Object} AccountIdParts
 * @property {'implicit' | 'named' | 'eth-implicit'} kind - Whether the id is a 64-hex implicit id, a named id or an `0x` id.
 * @property {string | undefined} topLevel - The top-level account of a named id, e.g. `near` for `alice.near`.
 * @property {number} depth - The number of dot-separated segments in the id.
 */

/**
 * The existence check of an account id.
 *
 * @typedef {Object} AccountPresence
 * @property {string} accountId - The id that was checked.
 * @property {boolean} exists - Whether the account is on chain.
 * @property {number} checkedAt - When the check ran, in milliseconds since the epoch.
 */

/**
 * The length limits of a near account id.
 *
 * @typedef {Object} AccountIdLimits
 * @property {number} minLength - The shortest valid id.
 * @property {number} maxLength - The longest valid id.
 */

/**
 * The account id length limits enforced by the protocol.
 *
 * @type {AccountIdLimits}
 */
export const ACCOUNT_ID_LIMITS = { minLength: 2, maxLength: 64 }

export default class AccountIdResolver {
  /**
   * Creates a resolver that validates account ids and checks whether they exist.
   *
   * @param {NearRpcClient} client - The rpc client used for `view_account` lookups.
   * @param {number} [presenceTtl] - How long, in milliseconds, an existence check is reused (default: 30000).
   */
  constructor (client, presenceTtl = 30000) {
    /**
     * The node connection used for the `view_account` existence checks.
     *
     * @protected
     * @type {NearRpcClient}
     */
    this._client = client

    /**
     * How long an existence check is reused.
     *
     * @protected
     * @type {number}
     */
    this._presenceTtl = presenceTtl

    /**
     * The existence checks done so far, keyed by account id.
     *
     * @protected
     * @type {Map<string, AccountPresence>}
     */
    this._presence = new Map()

    /**
     * The length limits enforced by `parse`.
     *
     * @protected
     * @type {AccountIdLimits}
     */
    this._limits = ACCOUNT_ID_LIMITS

    /**
     * The id parsed most recently, with its parts.
     *
     * @protected
     * @type {AccountIdParts | undefined}
     */
    this._lastParsed = undefined

    /**
     * The registrar account of the network (e.g. `near` or `testnet`), read from the node on demand.
     *
     * @protected
     * @type {string | undefined}
     */
    this._registrar = undefined

    /**
     * The result of the last existence check, kept for quick re-validation in forms.
     *
     * @protected
     * @type {AccountPresence | undefined}
     */
    this._lastPresence = undefined
  }

  /**
   * Validates an account id and splits it into its parts.
   *
   * @param {string} accountId - The id to parse.
   * @returns {AccountIdParts} The kind, top-level account and depth of the id.
   * @throws {InvalidAccountIdError} If the id is shorter than the minimum length.
   * @throws {InvalidAccountIdError} If the id is longer than the maximum length.
   * @throws {InvalidAccountIdError} If the id contains characters the naming pattern rejects.
   */
  parse (accountId) {
    const valid = accountId.length >= this._limits.minLength &&
      accountId.length <= this._limits.maxLength &&
      /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/.test(accountId)

    if (!valid) {
      throw new InvalidAccountIdError(accountId)
    }

    const segments = accountId.split('.')
    const kind = /^[0-9a-f]{64}$/.test(accountId) ? 'implicit' : /^0x[0-9a-f]{40}$/.test(accountId) ? 'eth-implicit' : 'named'

    this._lastParsed = { kind, topLevel: kind === 'named' ? segments.at(-1) : undefined, depth: segments.length }

    return this._lastParsed
  }

  /**
   * Checks whether an account exists on chain.
   *
   * @param {string} accountId - The id to check.
   * @returns {Promise<AccountPresence>} Whether the account exists and when that was checked.
   */
  async checkPresence (accountId) {
    const stored = this._presence.get(accountId)

    if (stored && Date.now() - stored.checkedAt < this._presenceTtl) {
      this._lastPresence = stored

      return stored
    }

    let exists = true

    try {
      await this._client.query({ request_type: 'view_account', finality: 'final', account_id: accountId })
    } catch {
      exists = false
    }

    this._lastPresence = { accountId, exists, checkedAt: Date.now() }
    this._presence.set(accountId, this._lastPresence)

    return this._lastPresence
  }

  /**
   * Returns the registrar account of the network the node follows.
   *
   * @returns {Promise<string>} `near` on mainnet and `testnet` on testnet.
   */
  async getRegistrar () {
    if (!this._registrar) {
      const status = await this._client.getStatus()

      this._registrar = status.chainId === 'mainnet' ? 'near' : 'testnet'
    }

    return this._registrar
  }
}
