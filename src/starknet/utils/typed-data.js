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

import { shortString } from 'starknet'

import { WALLET_SIGNING_DOMAIN } from '../constants.js'

/** @typedef {import('starknet').TypedData} TypedData */
/** @typedef {import('starknet').Call} StarknetCall */
/** @typedef {import('../types.js').TypedDataDomainConfig} TypedDataDomainConfig */
/** @typedef {import('../types.js').SessionKeyPolicy} SessionKeyPolicy */

/**
 * One member of a SNIP-12 struct definition.
 *
 * @typedef {Object} TypedDataMember
 * @property {string} name - The member name as it appears in the message.
 * @property {string} type - The SNIP-12 type of the member, such as felt, u256 or a struct name.
 */

/**
 * The SNIP-9 message an account signs so that a third party can execute calls for it.
 *
 * @typedef {Object} OutsideExecutionMessage
 * @property {string} caller - The only address allowed to submit the execution, or ANY_CALLER.
 * @property {string} nonce - A one-time value that prevents replays.
 * @property {number} executeAfter - The earliest timestamp at which the execution is valid.
 * @property {number} executeBefore - The latest timestamp at which the execution is valid.
 * @property {Array<StarknetCall>} calls - The calls performed by the account.
 */

/**
 * Wraps a message in a typed data document using the given domain.
 *
 * @param {string} primaryType - The name of the struct being signed.
 * @param {Record<string, TypedDataMember[]>} types - The struct definitions, excluding StarknetDomain.
 * @param {Record<string, unknown>} message - The values of the primary struct.
 * @param {TypedDataDomainConfig} [domain] - The signing domain; the wallet's own domain when omitted.
 * @returns {TypedData} A complete SNIP-12 document, ready to hash or sign.
 */
export function buildTypedData (primaryType, types, message, domain = WALLET_SIGNING_DOMAIN) {
  return {
    domain,
    primaryType,
    types: {
      StarknetDomain: [
        { name: 'name', type: 'shortstring' },
        { name: 'version', type: 'shortstring' },
        { name: 'chainId', type: 'shortstring' },
        { name: 'revision', type: 'shortstring' }
      ],
      ...types
    },
    message
  }
}

/**
 * Builds the SNIP-9 outside-execution document a paymaster asks the account to sign.
 *
 * @param {OutsideExecutionMessage} execution - The caller, nonce, time window and calls.
 * @param {string} chainId - The chain the execution is bound to.
 * @param {number | undefined} version - The outside-execution version advertised by the account (default: 2).
 * @returns {TypedData} The typed data whose signature authorises the execution.
 */
export function buildOutsideExecutionTypedData (execution, chainId, version = 2) {
  return buildTypedData('OutsideExecution', {
    OutsideExecution: [
      { name: 'Caller', type: 'ContractAddress' },
      { name: 'Nonce', type: 'felt' },
      { name: 'Execute After', type: 'u128' },
      { name: 'Execute Before', type: 'u128' },
      { name: 'Calls', type: 'Call*' }
    ],
    Call: [
      { name: 'To', type: 'ContractAddress' },
      { name: 'Selector', type: 'selector' },
      { name: 'Calldata', type: 'felt*' }
    ]
  }, execution, { name: 'Account.execute_from_outside', version: String(version), chainId, revision: 1 })
}

/**
 * Builds the document an account owner signs to grant a session key.
 *
 * @param {SessionKeyPolicy} policy - The permissions given to the session key.
 * @param {string} sessionPublicKey - The public key of the session signer.
 * @param {string} chainId - The chain on which the session is valid.
 * @returns {TypedData} The typed data describing the session grant.
 */
export function buildSessionGrantTypedData (policy, sessionPublicKey, chainId) {
  return buildTypedData('SessionGrant', {
    SessionGrant: [
      { name: 'Session Key', type: 'felt' },
      { name: 'Contract', type: 'ContractAddress' },
      { name: 'Expires At', type: 'u128' }
    ]
  }, {
    'Session Key': sessionPublicKey,
    Contract: policy.contractAddress,
    'Expires At': policy.expiresAt
  }, { name: 'wdk-session', version: '1', chainId, revision: 1 })
}

/**
 * Reports whether a document uses the legacy revision-0 hashing.
 *
 * @param {import('starknet').TypedData} typedData - The document to inspect.
 * @returns {boolean} True for revision 0 documents, which are hashed with pedersen.
 */
export function isLegacyRevision (typedData) {
  return !typedData.domain.revision || String(typedData.domain.revision) === '0'
}

/**
 * Encodes a short text so it fits in a single felt of a typed data message.
 *
 * @param {string} text - The ascii text, at most 31 characters long.
 * @param {boolean} [truncate] - Cut longer texts to 31 characters instead of rejecting them (default: false).
 * @returns {string} The hex encoded felt.
 */
export function toShortStringFelt (text, truncate = false) {
  const value = truncate ? text.slice(0, 31) : text
  return shortString.encodeShortString(value)
}
