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

/** @typedef {import('../providers/zkevm-rpc.js').ZkevmGasPrices} ZkevmGasPrices */

/**
 * One of the speed options offered when a user picks a gas price.
 *
 * @typedef {Object} InternalGasTier
 * @property {string} label - The name shown to the user, such as normal or fast.
 * @property {bigint} gasPrice - The gas price of the tier, in wei.
 */

/**
 * The cost of a transaction at a given gas price.
 *
 * @typedef {Object} FeeEstimate
 * @property {bigint} gasLimit - The gas limit the transaction will be sent with.
 * @property {bigint} gasPrice - The gas price used for the estimate.
 * @property {bigint} fee - The product of the two, in wei.
 */

/**
 * Adds a percentage buffer on top of a gas limit returned by eth_estimateGas.
 *
 * @param {bigint} estimate - The node's gas estimate.
 * @param {number} [bufferPercent] - The percentage added to the estimate (default: 25).
 * @param {bigint} [minimum=21000n] - The lowest gas limit ever returned.
 * @returns {bigint} The buffered gas limit.
 */
export function bufferGasLimit (estimate, bufferPercent = 25, minimum = 21000n) {
  const buffered = estimate * BigInt(100 + bufferPercent) / 100n
  return buffered > minimum ? buffered : minimum
}

/**
 * Builds the normal and fast tiers from the sequencer's gas prices.
 *
 * @param {ZkevmGasPrices} prices - The prices reported by the node.
 * @param {number} [fastMultiplier] - The factor applied to the effective price for the fast tier (default: 1.2).
 * @returns {GasTier[]} The two tiers, slowest first.
 */
export function toGasTiers (prices, fastMultiplier = 1.2) {
  const fast = prices.effectiveGasPrice * BigInt(Math.round(fastMultiplier * 100)) / 100n

  return [
    { label: 'normal', gasPrice: prices.effectiveGasPrice },
    { label: 'fast', gasPrice: fast }
  ]
}

/**
 * Estimates the fee of a transaction at a gas price.
 *
 * @param {bigint} gasLimit - The gas limit of the transaction.
 * @param {bigint} gasPrice - The gas price, in wei.
 * @param {bigint | undefined} l1DataFee - An extra fixed charge for publishing calldata on l1 (default: 0n).
 * @returns {FeeEstimate} The gas limit, price and resulting fee.
 */
export function estimateFee (gasLimit, gasPrice, l1DataFee = 0n) {
  return { gasLimit, gasPrice, fee: gasLimit * gasPrice + l1DataFee }
}

/**
 * Formats a wei amount as ETH with a fixed number of decimals.
 *
 * @param {bigint} wei - The amount in wei.
 * @param {number} [decimals] - The number of fractional digits to keep (default: 5).
 * @param {string} [unit] - The unit suffix appended to the number (default: 'ETH').
 * @returns {string} The formatted amount, such as "0.00021 ETH".
 */
export function formatEth (wei, decimals = 5, unit = 'ETH') {
  const whole = wei / 10n ** 18n
  const fraction = (wei % 10n ** 18n).toString().padStart(18, '0').slice(0, decimals)

  return `${whole}.${fraction} ${unit}`
}

/**
 * Caps a gas price at a ceiling chosen by the user.
 *
 * @param {bigint} gasPrice - The price suggested by the node.
 * @param {bigint | null} [ceiling=null] - The highest price accepted, or null to leave the price as is.
 * @returns {bigint} The price, never above the ceiling.
 */
export function capGasPrice (gasPrice, ceiling = null) {
  if (ceiling === null) {
    return gasPrice
  }

  return gasPrice > ceiling ? ceiling : gasPrice
}

/**
 * Tells whether two gas prices differ enough to justify replacing a pending transaction.
 *
 * @param {bigint} previous - The gas price of the pending transaction.
 * @param {bigint} next - The candidate replacement gas price.
 * @param {number} [minBumpPercent] - The smallest increase the node accepts for a replacement (default: 10).
 * @returns {boolean} True if the replacement would be accepted.
 */
export function isValidReplacement (previous, next, minBumpPercent = 10) {
  return next * 100n >= previous * BigInt(100 + minBumpPercent)
}

/**
 * Converts a gas price in wei to gwei for display.
 *
 * @param {bigint} wei - The gas price in wei.
 * @param {boolean | undefined} round - Round to the nearest whole gwei instead of keeping three decimals (default: true).
 * @returns {number} The gas price in gwei.
 */
export function toGwei (wei, round = true) {
  const gwei = Number(wei) / 1e9
  return round ? Math.round(gwei) : Math.round(gwei * 1000) / 1000
}
