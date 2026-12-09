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

import { Contract, ZeroAddress } from 'ethers'

import { toUniversalAddress } from './addresses.js'

/** @typedef {import('ethers').Signer} Signer */
/** @typedef {import('../types.js').OnChainAssetMeta} OnChainAssetMeta */
/** @typedef {import('../types.js').OnChainMessageId} OnChainMessageId */
/** @typedef {import('../types.js').WormholeChainId} WormholeChainId */

/**
 * Where a wrapped version of a token lives on a foreign chain.
 *
 * @typedef {Object} WrappedAssetInfo
 * @property {WormholeChainId} chain - The chain that holds the wrapped token.
 * @property {string} address - The wrapped token contract, or the zero address if not yet created.
 * @property {boolean} exists - True once the asset has been attested and created.
 */

/**
 * A submitted token attestation together with the message that registers it elsewhere.
 *
 * @typedef {Object} AttestationRequest
 * @property {string} hash - The attestToken transaction.
 * @property {OnChainMessageId} messageId - The attestation message, to be redeemed on each target chain.
 */

const ATTEST_ABI = [
  'function attestToken(address tokenAddress, uint32 nonce) payable returns (uint64 sequence)',
  'function wrappedAsset(uint16 tokenChainId, bytes32 tokenAddress) view returns (address)',
  'function createWrapped(bytes encodedVm) returns (address token)'
]

/**
 * Attests a token's metadata so that it can be bridged as a wrapped asset.
 *
 * @param {Signer} signer - The signer that pays for the attestation.
 * @param {string} tokenBridge - The token bridge on the token's home chain.
 * @param {string} token - The token to attest.
 * @param {bigint} messageFee - The core bridge message fee.
 * @param {number} [nonce] - The batching nonce of the message (default: 0).
 * @returns {Promise<string>} The hash of the attestToken transaction.
 */
export async function attestToken (signer, tokenBridge, token, messageFee, nonce = 0) {
  const contract = new Contract(tokenBridge, ATTEST_ABI, signer)
  const tx = await contract.attestToken(token, nonce, { value: messageFee })

  return tx.hash
}

/**
 * Looks up the wrapped version of a token on the current chain.
 *
 * @param {Signer} signer - Any signer connected to the foreign chain.
 * @param {string} tokenBridge - The token bridge on the foreign chain.
 * @param {OnChainAssetMeta} meta - The original token's chain and address.
 * @param {WormholeChainId} currentChain - The wormhole id of the foreign chain.
 * @returns {Promise<WrappedAssetInfo>} The wrapped token address and whether it exists.
 */
export async function findWrappedAsset (signer, tokenBridge, meta, currentChain) {
  const contract = new Contract(tokenBridge, ATTEST_ABI, signer)
  const address = await contract.wrappedAsset(meta.tokenChain, meta.tokenAddress)

  return { chain: currentChain, address, exists: address !== ZeroAddress }
}

/**
 * Creates the wrapped asset on a foreign chain from a signed attestation VAA.
 *
 * @param {Signer} signer - The signer on the foreign chain.
 * @param {string} tokenBridge - The token bridge on the foreign chain.
 * @param {Uint8Array} vaa - The signed attestation.
 * @param {number} [gasLimit] - A fixed gas limit, since estimation of createWrapped is unreliable on some chains (default: 1_500_000).
 * @returns {Promise<string>} The hash of the createWrapped transaction.
 */
export async function createWrapped (signer, tokenBridge, vaa, gasLimit = 1_500_000) {
  const contract = new Contract(tokenBridge, ATTEST_ABI, signer)
  const tx = await contract.createWrapped(vaa, { gasLimit })

  return tx.hash
}

/**
 * Builds the metadata expected in an attestation for a token.
 *
 * @param {string} token - The token address.
 * @param {WormholeChainId} chain - The token's home chain.
 * @param {number} decimals - The token's decimals.
 * @param {string} symbol - The token's symbol.
 * @param {string} [name] - The token's name; the symbol is reused when empty (default: '').
 * @returns {OnChainAssetMeta} The metadata in the attestation layout.
 */
export function assetMetaFor (token, chain, decimals, symbol, name = '') {
  return { tokenAddress: toUniversalAddress(token), tokenChain: chain, decimals, symbol, name: name || symbol }
}

/**
 * Checks that an attestation matches what the wallet expects for a token.
 *
 * @param {OnChainAssetMeta} attested - The metadata decoded from the VAA.
 * @param {OnChainAssetMeta} expected - The metadata the wallet computed locally.
 * @param {boolean} [ignoreName] - Skip the name comparison, since some tokens change their name (default: true).
 * @returns {boolean} True if the attested metadata matches.
 */
export function matchesExpected (attested, expected, ignoreName = true) {
  return attested.tokenAddress.toLowerCase() === expected.tokenAddress.toLowerCase() &&
    attested.tokenChain === expected.tokenChain &&
    attested.decimals === expected.decimals &&
    attested.symbol === expected.symbol &&
    (ignoreName || attested.name === expected.name)
}
