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

import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519'

import { genAddressSeed, getZkLoginSignature, jwtToAddress } from '@mysten/sui/zklogin'

import { messageWithIntent } from '@mysten/sui/cryptography'

import { ZkLoginSessionExpiredError } from '../errors.js'

/** @typedef {import('@mysten/sui/zklogin').ZkLoginSignatureInputs} ZkLoginProof */

/**
 * The intent scope that tells validators which kind of payload a signature is meant for.
 *
 * @typedef {'TransactionData' | 'PersonalMessage' | 'CheckpointSummary'} TypedDataScope
 */

/**
 * A payload wrapped with the intent prefix that Sui prepends before hashing and signing.
 *
 * @typedef {object} TypedDataIntent
 * @property {TypedDataScope} scope - What kind of data the signature authorizes.
 * @property {Uint8Array} bytes - The raw payload that follows the three-byte intent prefix.
 */

/**
 * A finished zkLogin signature together with the data it covers.
 *
 * @typedef {Object} TypedDataSignature
 * @property {string} signature - The serialized zkLogin signature, ready to attach to a transaction.
 * @property {TypedDataIntent} intent - The scoped payload that was signed.
 */

/**
 * The session material produced once an OpenID provider has issued a token.
 *
 * @typedef {Object} InternalZkLoginSession
 * @property {string} jwt - The id token issued by the OpenID provider for the user.
 * @property {string} userSalt - The salt that keeps the user's Sui address unlinkable to their provider identity.
 * @property {number} maxEpoch - The last epoch in which the ephemeral key may sign.
 * @property {ZkLoginProof} proof - The zero-knowledge proof returned by the proving service.
 */

/**
 * Signs Sui intents with an ephemeral key whose authority comes from an OpenID token and a zero-knowledge proof.
 */
export default class ZkLoginSigner {
  /**
   * Creates a signer for an established zkLogin session.
   *
   * @param {ZkLoginSession} session - The token, salt, epoch limit and proof that back the ephemeral key.
   * @param {Uint8Array} ephemeralSecretKey - The 32-byte secret key of the short-lived ed25519 key pair.
   * @param {string | undefined} keyClaimName - The token claim used to derive the address seed (default: 'sub').
   */
  constructor (session, ephemeralSecretKey, keyClaimName = 'sub') {
    /** @private */
    this._session = session

    /** @private */

    this._ephemeral = Ed25519Keypair.fromSecretKey(ephemeralSecretKey)

    /** @private */
    this._keyClaimName = keyClaimName
  }

  /** @type {string} */
  get address () {
    return jwtToAddress(this._session.jwt, this._session.userSalt)
  }

  /**
   * Wraps raw bytes with the intent prefix for the given scope.
   *
   * @param {Uint8Array} bytes - The serialized transaction data or message to scope.
   * @param {TypedDataScope} [scope] - The intent scope that tells validators how to interpret the bytes (default: 'TransactionData').
   * @returns {TypedDataIntent} The scope and payload, ready for hashing.
   */
  buildIntent (bytes, scope = 'TransactionData') {
    return { scope, bytes }
  }

  /**
   * Produces a zkLogin signature for an intent, checking first that the session is still alive.
   *
   * @param {TypedDataIntent} intent - The scoped payload to authorize.
   * @param {number} currentEpoch - The epoch reported by the full node right before signing.
   * @returns {Promise<TypedDataSignature>} The serialized zkLogin signature and the intent it covers.
   * @throws {ZkLoginSessionExpiredError} If the current epoch is past the session's maximum epoch, or the intent is scoped to a checkpoint summary.
   */
  async signIntent (intent, currentEpoch) {
    if (intent.scope === 'CheckpointSummary') {
      throw new TypeError('A wallet cannot sign checkpoint summaries.')
    }

    if (currentEpoch > this._session.maxEpoch) {
      throw new ZkLoginSessionExpiredError(this._session.maxEpoch, currentEpoch)
    }

    const { signature: userSignature } = await this._ephemeral.signWithIntent(intent.bytes, intent.scope)

    const signature = getZkLoginSignature({
      inputs: {
        ...this._session.proof,
        addressSeed: this._addressSeed().toString()
      },
      maxEpoch: this._session.maxEpoch,
      userSignature
    })

    return { signature, intent }
  }

  /**
   * Tells whether the session can still sign at a given epoch.
   *
   * @param {number} currentEpoch - The epoch to test the session against.
   * @param {number} [safetyMargin] - How many epochs before the limit the session is treated as expired (default: 1).
   * @returns {boolean} True if the session will still be valid after the margin is applied.
   */
  isUsableAt (currentEpoch, safetyMargin = 1) {
    return currentEpoch + safetyMargin <= this._session.maxEpoch
  }

  /**
   * Builds the bytes that would be signed for an intent, without signing them.
   *
   * @param {Object} intent - The scoped payload to prefix.
   * @returns {Uint8Array} The intent prefix followed by the payload.
   */
  previewSigningBytes (intent) {
    return messageWithIntent(intent.scope, intent.bytes)
  }

  /**
   * Derives the address seed from the configured token claim and the user salt.
   *
   * @protected
   * @returns {bigint} The Poseidon hash that binds the proof to this user and application.
   */
  _addressSeed () {
    const payload = JSON.parse(Buffer.from(this._session.jwt.split('.')[1], 'base64url').toString())
    const audience = Array.isArray(payload.aud) ? payload.aud[0] : payload.aud

    return genAddressSeed(BigInt(this._session.userSalt), this._keyClaimName, payload[this._keyClaimName], audience)
  }

  /**
   * Signs a UTF-8 message under the PersonalMessage scope.
   *
   * @param {string} text - The message shown to the user before they approve it.
   * @param {number} currentEpoch - The epoch reported by the full node right before signing.
   * @returns {Promise<{ signature: string, intent: TypedDataIntent }>} The zkLogin signature over the scoped message.
   */
  async signPersonalMessage (text, currentEpoch) {
    return await this.signIntent(this.buildIntent(new TextEncoder().encode(text), 'PersonalMessage'), currentEpoch)
  }

  /**
   * Checks that a signature was produced for the scope a caller expects.
   *
   * @param {TypedDataSignature} signed - The signature and intent returned by an earlier signing call.
   * @param {TypedDataScope} expectedScope - The scope the caller requires, such as 'TransactionData'.
   * @returns {boolean} True if the signed intent carries the expected scope.
   */
  hasScope (signed, expectedScope) {
    return signed.intent.scope === expectedScope
  }

  /**
   * Forgets the ephemeral key so that it can no longer sign (see [BIP-84](https://github.com/bitcoin/bips/blob/master/bip-0084.mediawiki)).
   */
  dispose () {
    this._ephemeral = undefined
  }
}
