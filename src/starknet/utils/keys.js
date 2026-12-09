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

import { HDKey } from '@scure/bip32'
import { mnemonicToSeedSync } from '@scure/bip39'
import { ec, encode } from 'starknet'

import { InvalidSessionPolicyError, SessionKeyExpiredError } from '../errors.js'

/** @typedef {import('../wallet-account-starknet.js').StarknetKeyPair} StarknetKeyPair */
/** @typedef {import('../types.js').SessionKeyPolicy} SessionKeyPolicy */
/** @typedef {import('../types.js').TypedDataDomainConfig} TypedDataDomainConfig */

/**
 * The bip-44 coin type registered for starknet.
 *
 * @private
 * @type {number}
 */
const STARKNET_COIN_TYPE = 9004

/**
 * A short-lived key allowed to sign a narrow set of calls on behalf of the account.
 *
 * @typedef {Object} SessionKey
 * @property {StarknetKeyPair} keyPair - The key pair of the session signer.
 * @property {SessionKeyPolicy} policy - What the session key may do, and until when.
 */

/**
 * Turns a mnemonic or raw seed into a bip-32 root node.
 *
 * @param {string | Uint8Array} seed - The mnemonic words or the 64 seed bytes.
 * @param {string | undefined} passphrase - The optional bip-39 passphrase mixed into the seed (default: '').
 * @returns {HDKey} The root node of the derivation tree.
 */
export function toRootKey (seed, passphrase = '') {
  const bytes = typeof seed === 'string' ? mnemonicToSeedSync(seed, passphrase) : seed
  return HDKey.fromMasterSeed(bytes)
}

/**
 * Derives a stark curve key pair by grinding a secp256k1 child key into the stark field.
 *
 * @param {string | Uint8Array} seed - The wallet seed.
 * @param {string} path - The path relative to m/44'/9004'.
 * @returns {StarknetKeyPair} The private and public stark keys at the given path.
 */
export function deriveStarkKeyPair (seed, path) {
  const child = toRootKey(seed).derive(`m/44'/${STARKNET_COIN_TYPE}'/${path}`)
  const privateKey = encode.utf8ToArray(ec.starkCurve.grindKey(child.privateKey))

  return { privateKey, publicKey: ec.starkCurve.getStarkKey(privateKey) }
}

/**
 * Creates a random session key restricted by a policy.
 *
 * @param {SessionKeyPolicy} policy - The contract, selectors and expiry granted to the key.
 * @param {number} [ttlSeconds] - The lifetime used when the policy has no expiry of its own (default: 3600).
 * @returns {{ keyPair: StarknetKeyPair, policy: SessionKeyPolicy }} The freshly generated session key and its effective policy.
 */
export function createSessionKey (policy, ttlSeconds = 3600) {
  const privateKey = ec.starkCurve.utils.randomPrivateKey()
  const expiresAt = policy.expiresAt || Math.floor(Date.now() / 1000) + ttlSeconds

  return {
    keyPair: { privateKey, publicKey: ec.starkCurve.getStarkKey(privateKey) },
    policy: { ...policy, expiresAt }
  }
}

/**
 * Throws if a session key can no longer be used.
 *
 * @param {SessionKey} sessionKey - The session key about to sign.
 * @param {number} [clockSkewSeconds] - The tolerance granted for differences between local and sequencer clocks (default: 30).
 * @throws {SessionKeyExpiredError} If the policy expiry is in the past.
 * @throws {InvalidSessionPolicyError} If the policy grants no entrypoint selectors.
 */
export function assertSessionActive (sessionKey, clockSkewSeconds = 30) {
  const now = Math.floor(Date.now() / 1000)

  if (sessionKey.policy.selectors.length === 0) {
    throw new InvalidSessionPolicyError(sessionKey.policy.contractAddress)
  }

  if (sessionKey.policy.expiresAt + clockSkewSeconds < now) {
    throw new SessionKeyExpiredError(sessionKey.policy.expiresAt)
  }
}

/**
 * Builds the domain under which an owner authorises a session key.
 *
 * @param {string} chainId - The short-string chain id of the target network.
 * @param {string | undefined} appName - The application name displayed in the signing prompt (default: 'session').
 * @returns {TypedDataDomainConfig} A revision-1 domain bound to the given chain.
 */
export function sessionDomain (chainId, appName = 'session') {
  return { name: appName, version: '1', chainId, revision: 1 }
}
