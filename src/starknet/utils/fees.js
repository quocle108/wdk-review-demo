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

/** @typedef {import('../paymaster/paymaster-client.js').PaymasterTokenQuote} PaymasterTokenQuote */
/** @typedef {import('../types.js').SponsoredUserOperation} SponsoredUserOperation */

/**
 * The resource bounds of a v3 starknet transaction.
 *
 * @typedef {Object} ResourceBounds
 * @property {bigint} maxAmount - The most units of the resource the transaction may consume.
 * @property {bigint} maxPricePerUnit - The highest price, in fri, paid for one unit.
 */

/**
 * The v3 resource bounds of a transaction together with the fee they cap.
 *
 * @typedef {Object} FeeBreakdown
 * @property {ResourceBounds} l1Gas - The bounds placed on l1 gas.
 * @property {ResourceBounds} l2Gas - The bounds placed on l2 gas.
 * @property {{ maxAmount: bigint, maxPricePerUnit: bigint }} l1DataGas - The bounds placed on blob data gas.
 * @property {bigint} total - The worst-case fee implied by all three bounds.
 */

/**
 * The fee a sponsored user operation costs once converted to the gas token.
 *
 * @typedef {Object} UserOperationFeeQuote
 * @property {bigint} feeInStrk - The estimated fee, in fri.
 * @property {bigint} feeInGasToken - The same fee converted into the gas token's base unit.
 * @property {string} gasToken - The token being charged.
 */

/**
 * Inflates an estimated amount by a percentage margin.
 *
 * @param {bigint} amount - The raw estimate returned by the node.
 * @param {number} [marginPercent=50] - The percentage added to cover price movement.
 * @returns {bigint} The estimate with the margin applied, rounded up.
 */
export function withMargin (amount, marginPercent = 50) {
  return (amount * BigInt(100 + marginPercent) + 99n) / 100n
}

/**
 * Builds v3 resource bounds from a node fee estimate.
 *
 * @param {bigint} gasConsumed - The l1 gas the simulation consumed.
 * @param {bigint} gasPrice - The current l1 gas price, in fri.
 * @param {bigint} [l2GasCap] - A fixed ceiling on the l2 gas amount (default: 0n).
 * @returns {FeeBreakdown} The bounds to attach to the transaction and their total.
 */
export function toResourceBounds (gasConsumed, gasPrice, l2GasCap = 0n) {
  const l1Gas = { maxAmount: withMargin(gasConsumed), maxPricePerUnit: withMargin(gasPrice) }
  const l2Gas = { maxAmount: l2GasCap, maxPricePerUnit: 0n }
  const l1DataGas = { maxAmount: 0n, maxPricePerUnit: 0n }

  return { l1Gas, l2Gas, l1DataGas, total: l1Gas.maxAmount * l1Gas.maxPricePerUnit }
}

/**
 * Converts a STRK denominated fee into the paymaster's gas token.
 *
 * @param {bigint} feeInStrk - The fee in fri.
 * @param {PaymasterTokenQuote} quote - The price of the gas token as reported by the paymaster.
 * @param {number} [slippageBps=100] - The tolerance, in basis points, added to protect against price drift.
 * @returns {UserOperationFeeQuote} The fee expressed in both units.
 */
export function quoteInGasToken (feeInStrk, quote, slippageBps = 100) {
  const scale = 10n ** BigInt(quote.decimals)
  const raw = feeInStrk * scale / quote.priceInStrk

  return {
    feeInStrk,
    feeInGasToken: raw * BigInt(10_000 + slippageBps) / 10_000n,
    gasToken: quote.token
  }
}

/**
 * Checks a sponsored operation's fee against a ceiling chosen by the user.
 *
 * @param {UserOperationFeeQuote} quote - The fee quote for the operation.
 * @param {bigint | null} [ceiling] - The largest acceptable gas token amount, or null for no ceiling (default: null).
 * @returns {boolean} True when the operation stays within the ceiling.
 */
export function isWithinCeiling (quote, ceiling = null) {
  return ceiling === null || quote.feeInGasToken <= ceiling
}

/**
 * Formats a fee in fri as a human readable STRK amount.
 *
 * @param {bigint} fri - The fee, in fri.
 * @param {number | undefined} fractionDigits - The number of decimals kept in the output (default: 6).
 * @returns {string} The amount in STRK, such as "0.000412".
 */
export function formatStrk (fri, fractionDigits = 6) {
  const whole = fri / 10n ** 18n
  const fraction = (fri % 10n ** 18n).toString().padStart(18, '0').slice(0, fractionDigits)

  return `${whole}.${fraction}`
}

/**
 * Sums the reimbursement owed for a set of sponsored operations.
 *
 * @param {SponsoredUserOperation[]} operations - The operations that share a gas token.
 * @param {UserOperationFeeQuote[]} quotes - The fee quote of each operation, in the same order.
 * @returns {bigint} The total gas token amount owed to the paymaster.
 */
export function totalReimbursement (operations, quotes) {
  return operations.reduce((sum, op, i) => op.gasToken ? sum + quotes[i].feeInGasToken : sum, 0n)
}
