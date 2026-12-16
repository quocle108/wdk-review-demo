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

import { verifyTypedData } from 'ethers'

/** @typedef {import('ethers').TypedDataDomain} TypedDataDomain */
/** @typedef {import('ethers').TypedDataField} TypedDataField */
/** @typedef {import('../types.js').MultiChainTransferRoute} MultiChainTransferRoute */

/**
 * The EIP-712 document a relayer signs to commit to a delivery price.
 *
 * @typedef {Object} TypedDataQuote
 * @property {import('ethers').TypedDataDomain} domain - The relayer's signing domain.
 * @property {Record<string, TypedDataField[]>} types - The DeliveryQuote struct definition.
 * @property {RelayerQuoteMessage} message - The quoted values.
 */

/**
 * The signed offer of an automatic relayer to deliver a transfer for a fee.
 *
 * @typedef {Object} RelayerQuoteMessage
 * @property {number} targetChain - The wormhole chain the relayer will deliver to.
 * @property {string} token - The token being delivered.
 * @property {bigint} fee - The fee the relayer will deduct, in token base units.
 * @property {bigint} gasDropoff - The native gas the relayer will send to the recipient.
 * @property {number} expiry - The unix timestamp after which the quote is void.
 */

/**
 * The result of checking a quote against the relayer that supposedly issued it.
 *
 * @typedef {object} TypedDataQuoteCheck
 * @property {boolean} valid - True if the signature matches the expected relayer and the quote has not expired.
 * @property {string} recoveredSigner - The address recovered from the signature.
 */

/**
 * The struct definition shared by every delivery quote.
 *
 * @type {Record<string, TypedDataField[]>}
 */
const QUOTE_TYPES = {
  DeliveryQuote: [
    { name: 'targetChain', type: 'uint16' },
    { name: 'token', type: 'bytes32' },
    { name: 'fee', type: 'uint256' },
    { name: 'gasDropoff', type: 'uint256' },
    { name: 'expiry', type: 'uint64' }
  ]
}

/**
 * Wraps relayer quote values into a typed data document.
 *
 * @param {RelayerQuoteMessage} message - The values the relayer commits to.
 * @param {string} relayerContract - The relayer contract used as verifying contract.
 * @param {number} [evmChainId] - The chain id of the source chain, written into the domain (default: 1).
 * @param {string} [domainVersion] - The version of the relayer's quoting schema (default: '2').
 * @returns {{ domain: TypedDataDomain, types: Record<string, TypedDataField[]>, message: RelayerQuoteMessage }} The quote as an EIP-712 document.
 */
export function buildQuoteTypedData (message, relayerContract, evmChainId = 1, domainVersion = '2') {
  return {
    domain: { name: 'WormholeRelayerQuote', version: domainVersion, chainId: evmChainId, verifyingContract: relayerContract },
    types: QUOTE_TYPES,
    message
  }
}

/**
 * Verifies a signed quote and checks that it has not expired.
 *
 * @param {TypedDataQuote} quote - The quote received from the relayer.
 * @param {string} signature - The relayer's signature over the quote.
 * @param {string} expectedSigner - The relayer's known signing address.
 * @param {number} [graceSeconds] - Extra seconds a quote is still accepted after its expiry (default: 0).
 * @returns {TypedDataQuoteCheck} Whether the quote is valid, and who signed it.
 */
export function checkQuote (quote, signature, expectedSigner, graceSeconds = 0) {
  const recoveredSigner = verifyTypedData(quote.domain, quote.types, quote.message, signature)
  const fresh = quote.message.expiry + graceSeconds >= Math.floor(Date.now() / 1000)

  return { valid: fresh && recoveredSigner.toLowerCase() === expectedSigner.toLowerCase(), recoveredSigner }
}

/**
 * Picks the cheapest of several quotes for the same route.
 *
 * @param {Array<TypedDataQuote>} quotes - Quotes collected from different relayers.
 * @param {bigint} [minGasDropoff] - The least native gas the recipient must receive for a quote to qualify (default: 0n).
 * @returns {TypedDataQuote | undefined} The qualifying quote with the lowest fee.
 */
export function cheapestQuote (quotes, minGasDropoff = 0n) {
  return quotes
    .filter(q => q.message.gasDropoff >= minGasDropoff)
    .sort((a, b) => (a.message.fee < b.message.fee ? -1 : a.message.fee > b.message.fee ? 1 : 0))[0]
}

/**
 * Tells whether a quote covers a given route.
 *
 * @param {TypedDataQuote} quote - The relayer quote.
 * @param {MultiChainTransferRoute} route - The route of the pending transfer.
 * @returns {boolean} True when the target chain and token match.
 */
export function quoteMatchesRoute (quote, route) {
  return quote.message.targetChain === route.toChain && quote.message.token.toLowerCase() === route.token.toLowerCase()
}

/**
 * @param {bigint} amount - The amount sent into the bridge.
 * @param {TypedDataQuote} quote - The accepted quote.
 * @param {bigint} [dust] - The truncation lost to the 8-decimal wire format (default: 0n).
 * @returns {bigint} The net amount delivered on the target chain.
 */
export function netDelivered (amount, quote, dust = 0n) {
  const net = amount - quote.message.fee - dust
  return net > 0n ? net : 0n
}
