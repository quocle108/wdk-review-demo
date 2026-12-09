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

/** @typedef {import('../types.js').MultiChainDeposit} MultiChainDeposit */

/**
 * A token amount split at its decimal point.
 *
 * @typedef {Object} AmountParts
 * @property {bigint} whole - The integer part of the amount, in whole tokens.
 * @property {bigint} fraction - The remainder, in base units.
 */

/**
 * Parses a decimal string typed by a user into base units.
 *
 * @param {string} text - The amount as typed, such as "12.5".
 * @param {number} [decimals] - The decimals of the token being parsed (default: 18).
 * @param {boolean | undefined} allowTruncation - Drop excess fractional digits instead of returning null (default: false).
 * @returns {bigint | null} The amount in base units, or null if the text has too many decimals.
 */
export function parseAmount (text, decimals = 18, allowTruncation = false) {
  const [whole, fraction = ''] = text.trim().split('.')

  if (fraction.length > decimals && !allowTruncation) {
    return null
  }

  return BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt(fraction.slice(0, decimals).padEnd(decimals, '0') || '0')
}

/**
 * Splits a base-unit amount into its whole and fractional parts.
 *
 * @param {bigint} amount - The amount in base units.
 * @param {number} [decimals] - The decimals of the token, six for USDt (default: 6).
 * @returns {AmountParts} The whole tokens and the leftover base units.
 */
export function splitAmount (amount, decimals = 6) {
  const unit = 10n ** BigInt(decimals)
  return { whole: amount / unit, fraction: amount % unit }
}

/**
 * Sums the amounts of several bridge deposits that are still waiting to be claimed.
 *
 * @param {MultiChainDeposit[]} deposits - The deposits to add up.
 * @param {string | null} [token=null] - Only count deposits of this token, or every deposit when null.
 * @returns {bigint} The total amount, in base units.
 */
export function totalPending (deposits, token = null) {
  return deposits
    .filter(d => token === null || d.route.token.toLowerCase() === token.toLowerCase())
    .reduce((sum, d) => sum + d.amount, 0n)
}

/**
 * Applies a percentage to an amount, used for previews such as "send 50%".
 *
 * @param {bigint} amount - The full amount.
 * @param {number} [percent] - The share of the amount to keep (default: 100).
 * @returns {bigint} The resulting share, rounded down.
 */
export function percentOf (amount, percent = 100) {
  return amount * BigInt(Math.round(percent * 100)) / 10_000n
}

/**
 * Subtracts a reserve kept for gas from a native balance before a "send max".
 *
 * @param {bigint} balance - The native balance, in wei.
 * @param {bigint | undefined} gasReserve - The amount left behind to pay for future transactions (default: 50000000000000n).
 * @returns {bigint} The spendable amount, never negative.
 */
export function spendable (balance, gasReserve = 50000000000000n) {
  return balance > gasReserve ? balance - gasReserve : 0n
}
