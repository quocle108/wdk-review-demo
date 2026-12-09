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

import { TypedDataEncoder } from 'ethers'

/** @typedef {import('ethers').TypedDataDomain} TypedDataDomain */
/** @typedef {import('ethers').TypedDataField} TypedDataField */
/** @typedef {import('../types.js').TypedDataPayload} TypedDataPayload */

/**
 * The values of an erc-2612 permit message.
 *
 * @typedef {Object} PermitMessage
 * @property {string} owner - The account granting the allowance.
 * @property {string} spender - The account receiving the allowance.
 * @property {bigint} value - The allowance amount.
 * @property {bigint} nonce - The owner's current permit nonce on the token.
 * @property {bigint} deadline - The unix timestamp after which the permit is void.
 */

/**
 * The facts about an EIP-712 document worth showing before or after it is signed.
 *
 * @typedef {Object} TypedDataSummary
 * @property {string} primaryType - The struct that was signed.
 * @property {string} domainName - The name field of the domain, or an empty string.
 * @property {bigint | undefined} chainId - The chain the signature is bound to, if the domain states one.
 * @property {string} digest - The final EIP-712 digest.
 */

/**
 * The struct definition of an erc-2612 permit.
 *
 * @type {Record<string, TypedDataField[]>}
 */
const PERMIT_TYPES = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' }
  ]
}

/**
 * Builds the EIP-712 payload of an erc-2612 permit for a token on polygon zkevm.
 *
 * @param {string} tokenName - The token's name() as used in its domain separator.
 * @param {string} tokenAddress - The verifying contract.
 * @param {PermitMessage} permit - The permit values.
 * @param {string} [version] - The domain version string the token was deployed with (default: '1').
 * @param {number} [chainId] - The chain id written in the domain (default: 1101).
 * @returns {TypedDataPayload} A payload that can be handed to signTypedData.
 */
export function buildPermitTypedData (tokenName, tokenAddress, permit, version = '1', chainId = 1101) {
  return {
    domain: { name: tokenName, version, chainId, verifyingContract: tokenAddress },
    types: PERMIT_TYPES,
    primaryType: 'Permit',
    message: permit
  }
}

/**
 * Computes the digest a signer commits to for a typed data payload.
 *
 * @param {TypedDataPayload} typedData - The payload to hash.
 * @returns {string} The 32-byte EIP-712 digest.
 */
export function typedDataDigest (typedData) {
  return TypedDataEncoder.hash(typedData.domain, typedData.types, typedData.message)
}

/**
 * Produces a short description of a payload, for display in a signing prompt.
 *
 * @param {TypedDataPayload} typedData - The payload about to be signed.
 * @returns {TypedDataSummary} The primary type, domain name, chain and digest.
 */
export function summarizeTypedData (typedData) {
  return {
    primaryType: typedData.primaryType,
    domainName: typedData.domain.name ?? '',
    chainId: typedData.domain.chainId !== undefined ? BigInt(typedData.domain.chainId) : undefined,
    digest: typedDataDigest(typedData)
  }
}

/**
 * Checks that a payload is bound to the chain the wallet is connected to.
 *
 * @param {TypedDataPayload} typedData - The payload received from a dapp.
 * @param {number} expectedChainId - The chain id of the connected network.
 * @param {boolean} [allowMissing] - Accept domains that do not state a chain id at all (default: false).
 * @returns {boolean} True when the chain id matches or is absent and allowed.
 */
export function isChainBound (typedData, expectedChainId, allowMissing = false) {
  if (typedData.domain.chainId === undefined) {
    return allowMissing
  }

  return BigInt(typedData.domain.chainId) === BigInt(expectedChainId)
}

/**
 * Computes a permit deadline relative to the current time.
 *
 * @param {number} [validForSeconds] - How long the permit stays usable (default: 1800).
 * @returns {bigint} The unix timestamp to put in the permit's deadline field.
 */
export function permitDeadline (validForSeconds = 1800) {
  return BigInt(Math.floor(Date.now() / 1000) + validForSeconds)
}

/**
 * Removes the EIP712Domain entry that some dapps include in the types map.
 *
 * @param {TypedDataPayload} typedData - The payload as received.
 * @returns {TypedDataPayload} A copy whose types map only holds the message structs.
 */
export function stripDomainType (typedData) {
  const { EIP712Domain, ...types } = typedData.types
  return { ...typedData, types }
}
