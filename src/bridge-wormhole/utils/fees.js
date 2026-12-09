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

/** @typedef {import('../bridge-protocol-wormhole.js').WormholeQuote} WormholeQuote */

/**
 * A fee split into the parts a user pays on each chain.
 *
 * @typedef {Object} BridgeFeeSummary
 * @property {bigint} sourceNative - The native token paid on the source chain: gas plus the message fee.
 * @property {bigint} tokenDeducted - The amount of the bridged token taken by the relayer.
 * @property {bigint} destinationNative - The native token the recipient pays to redeem manually.
 */

/**
 * Totals a quote into the fees paid on each side of the bridge.
 *
 * @param {WormholeQuote} quote - The quote returned by the protocol.
 * @param {bigint} [redeemGasCost] - The estimated cost of a manual redeem on the target chain (default: 0n).
 * @returns {{ sourceNative: bigint, tokenDeducted: bigint, destinationNative: bigint }} The fees grouped by chain and asset.
 */
export function summarizeFees (quote, redeemGasCost = 0n) {
  return {
    sourceNative: quote.gasEstimate + quote.messageFee,
    tokenDeducted: quote.relayerFee,
    destinationNative: quote.relayerFee > 0n ? 0n : redeemGasCost
  }
}

/**
 * Adds a safety margin to a relayer fee before it is passed as the arbiter fee.
 *
 * @param {bigint} fee - The fee published by the relayer.
 * @param {number} [marginBps] - The margin, in basis points, added to absorb price changes (default: 250).
 * @returns {bigint} The padded fee.
 */
export function padRelayerFee (fee, marginBps = 250) {
  return fee * BigInt(10_000 + marginBps) / 10_000n
}

/**
 * Tells whether a transfer is too small to be worth relaying.
 *
 * @param {bigint} amount - The amount being bridged.
 * @param {bigint} relayerFee - The relayer fee for the route.
 * @param {number | undefined} maxFeeShare - The largest fraction of the amount the fee may take (default: 0.1).
 * @returns {boolean} True when the fee would eat more than the allowed share.
 */
export function isDust (amount, relayerFee, maxFeeShare = 0.1) {
  return Number(relayerFee) > Number(amount) * maxFeeShare
}

/**
 * Converts a fee expressed in one token into another using a price ratio.
 *
 * @param {bigint} fee - The fee in the source asset's base units.
 * @param {number} price - How many target units one source unit is worth.
 * @param {number} [precision] - The number of decimals kept during the conversion (default: 8).
 * @returns {bigint} The fee in the target asset's base units.
 */
export function convertFee (fee, price, precision = 8) {
  const scale = 10 ** precision
  return fee * BigInt(Math.round(price * scale)) / BigInt(scale)
}

/**
 * Formats a fee summary as a single line for logs.
 *
 * @param {{ sourceNative: bigint, tokenDeducted: bigint, destinationNative: bigint }} summary - The fees to describe.
 * @param {string} [nativeSymbol] - The ticker of the source chain's native token (default: 'ETH').
 * @returns {string} A readable description of the fees.
 */
export function describeFees (summary, nativeSymbol = 'ETH') {
  return `source: ${summary.sourceNative} wei ${nativeSymbol}, relayer: ${summary.tokenDeducted}, redeem: ${summary.destinationNative}`
}

/**
 * Checks a quote against the configured bridge max fee.
 *
 * @param {WormholeQuote} quote - The quote to check.
 * @param {bigint | null} [maxFee] - The highest acceptable native fee, or null when no cap is set (default: null).
 * @returns {boolean} True if the quote is within the cap.
 */
export function withinMaxFee (quote, maxFee = null) {
  return maxFee === null || quote.messageFee + quote.gasEstimate <= maxFee
}
