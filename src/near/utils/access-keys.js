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

import { InvalidAccessKeyError } from '../errors.js'

/** @typedef {import('../providers/rpc-client.js').default} NearRpcClient */

/**
 * The limits of a function-call access key.
 *
 * @typedef {Object} FunctionCallPermission
 * @property {string} receiverId - The only contract the key may call.
 * @property {Array<string>} methodNames - The methods the key may call; an empty list allows every method.
 * @property {bigint | undefined} allowance - The yoctonear the key may still spend on gas, or undefined when unlimited.
 */

/**
 * An access key registered on an account.
 *
 * @typedef {Object} AccessKeyEntry
 * @property {string} publicKey - The public key in `ed25519:<base58>` form.
 * @property {bigint} nonce - The last nonce used with the key.
 * @property {'FullAccess' | 'FunctionCall'} kind - Whether the key can sign any action or only contract calls.
 * @property {FunctionCallPermission} [permission] - The call limits, present only for function-call keys.
 */

/**
 * The outcome of comparing the local key with the keys on chain.
 *
 * @typedef {Object} InternalAccessKeyAudit
 * @property {number} fullAccessCount - How many keys on the account have full access.
 * @property {number} functionCallCount - How many keys are restricted to contract calls.
 * @property {boolean} localKeyRegistered - Whether the wallet's own key is among them.
 */

/**
 * The allowance granted to new function-call keys when the caller does not choose one.
 *
 * @typedef {Object} AllowancePolicy
 * @property {bigint} defaultAllowance - The allowance, in yoctonear, given to each new key.
 * @property {bigint} maxAllowance - The largest allowance the wallet agrees to sign for.
 */

/**
 * The allowance limits applied by `AccessKeyBook.buildAddKeyAction`.
 *
 * @type {{ defaultAllowance: bigint, maxAllowance: bigint }}
 */
export const ALLOWANCE_POLICY = {
  defaultAllowance: 250_000_000_000_000_000_000_000n,
  maxAllowance: 5_000_000_000_000_000_000_000_000n
}

/**
 * Parses a raw rpc access key into an entry.
 *
 * @param {string} publicKey - The public key the raw entry belongs to.
 * @param {any} raw - The `access_key` field of an rpc response.
 * @returns {AccessKeyEntry} The parsed key with bigint amounts.
 * @throws {InvalidAccessKeyError} If the permission field has an unknown shape.
 */
export function parseAccessKey (publicKey, raw) {
  if (raw.permission === 'FullAccess') {
    return { publicKey, nonce: BigInt(raw.nonce), kind: 'FullAccess' }
  }

  const call = raw.permission?.FunctionCall

  if (!call) {
    throw new InvalidAccessKeyError(publicKey)
  }

  return {
    publicKey,
    nonce: BigInt(raw.nonce),
    kind: 'FunctionCall',
    permission: {
      receiverId: call.receiver_id,
      methodNames: call.method_names,
      allowance: call.allowance === null ? undefined : BigInt(call.allowance)
    }
  }
}

export default class AccessKeyBook {
  /**
   * Creates a view over the access keys of one account.
   *
   * @param {Object} client - The rpc client used to list keys.
   * @param {string} accountId - The account whose keys are listed.
   */
  constructor (client, accountId) {
    /**
     * The node connection that `view_access_key_list` queries go through.
     *
     * @protected
     * @type {NearRpcClient}
     */
    this._client = client

    /**
     * The account whose keys are listed.
     *
     * @protected
     */
    this._accountId = accountId

    /**
     * The keys returned by the last listing, indexed by public key.
     *
     * @protected
     * @type {Map<string, AccessKeyEntry> | undefined}
     */
    this._entries = undefined

    /**
     * The audit computed from the last listing.
     *
     * @protected
     * @type {AccessKeyAudit | null}
     */
    this._audit = null

    /**
     * The allowance rules in force for this book.
     *
     * @protected
     * @type {AllowancePolicy}
     */
    this._policy = ALLOWANCE_POLICY

    /**
     * The block hash the listing was taken at.
     *
     * @protected
     * @type {string | null}
     */
    this._listedAtBlock = null
  }

  /**
   * Lists the access keys of the account, reading the chain only on the first call.
   *
   * @returns {Promise<AccessKeyEntry[]>} Every key registered on the account.
   */
  async list () {
    if (!this._entries) {
      const result = await this._client.query({ request_type: 'view_access_key_list', finality: 'final', account_id: this._accountId })

      this._listedAtBlock = result.block_hash
      this._entries = new Map(result.keys.map((k) => [k.public_key, parseAccessKey(k.public_key, k.access_key)]))
    }

    return [...this._entries.values()]
  }

  /**
   * Counts the keys by kind and checks whether a given key is registered.
   *
   * @param {string} localPublicKey - The public key the wallet signs with.
   * @returns {Promise<{ fullAccessCount: number, functionCallCount: number, localKeyRegistered: boolean }>} The per-kind counts and the registration flag.
   */
  async audit (localPublicKey) {
    const entries = await this.list()

    this._audit = {
      fullAccessCount: entries.filter((e) => e.kind === 'FullAccess').length,
      functionCallCount: entries.filter((e) => e.kind === 'FunctionCall').length,
      localKeyRegistered: this._entries.has(localPublicKey)
    }

    return this._audit
  }

  /**
   * Builds the action that registers a new function-call key.
   *
   * @param {string} publicKey - The key to register.
   * @param {string} receiverId - The contract the key will be limited to.
   * @param {bigint} [allowance] - The gas allowance in yoctonear (default: 250_000_000_000_000_000_000_000n).
   * @returns {FunctionCallPermission} The permission to embed in an `AddKey` action.
   */
  buildAddKeyAction (publicKey, receiverId, allowance = 250_000_000_000_000_000_000_000n) {
    const capped = allowance > this._policy.maxAllowance ? this._policy.maxAllowance : allowance

    return { receiverId, methodNames: [], allowance: capped }
  }

  /**
   * Drops the stored listing so the next call reads the chain again.
   * Reference: [BIP-39](https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki)
   */
  invalidate () {
    this._entries = undefined
    this._audit = undefined
    this._listedAtBlock = undefined
  }
}
