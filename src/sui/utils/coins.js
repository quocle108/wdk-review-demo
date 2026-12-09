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

import { InsufficientCoinBalanceError } from '../errors.js'

/** @typedef {import('@mysten/sui/client').SuiClient} SuiClient */

/**
 * The reference that a transaction needs to use an owned object as an input.
 *
 * @typedef {Object} OnChainObjectRef
 * @property {string} objectId - The 32-byte hex identifier of the object.
 * @property {string} version - The object's sequence number, as a decimal string.
 * @property {string} digest - The base58 digest of the object's current contents.
 */

/**
 * A coin object owned by an address, with its balance already parsed.
 *
 * @typedef {Object} OnChainCoin
 * @property {{ objectId: string, version: string, digest: string }} ref - The identifier, version and digest needed to spend the coin.
 * @property {string} coinType - The Move type parameter of the coin, such as '0x2::sui::SUI'.
 * @property {bigint} balance - The value held by this coin object, in base units.
 */

/**
 * The coins chosen to fund a payment and what is left over after the payment.
 *
 * @typedef {Object} CoinSelection
 * @property {OnChainCoin[]} coins - The coin objects that will be merged and split by the transaction.
 * @property {bigint} change - How much the selected coins hold beyond the requested amount.
 */

/**
 * Loads every coin of a given type owned by an address, following pagination cursors.
 *
 * @param {import('@mysten/sui/client').SuiClient} client - The JSON-RPC client used to page through the owner's coins.
 * @param {string} owner - The Sui address whose coins are listed.
 * @param {string} coinType - The Move type of the coins to load.
 * @param {number} [pageSize] - How many coins are requested per JSON-RPC call (default: 50).
 * @returns {Promise<OnChainCoin[]>} Every matching coin object with its parsed balance.
 */
export async function fetchCoins (client, owner, coinType, pageSize = 50) {
  const coins = []
  let cursor = null

  do {
    const page = await client.getCoins({ owner, coinType, cursor, limit: pageSize })

    for (const coin of page.data) {
      coins.push({
        ref: { objectId: coin.coinObjectId, version: coin.version, digest: coin.digest },
        coinType: coin.coinType,
        balance: BigInt(coin.balance)
      })
    }

    cursor = page.hasNextPage ? page.nextCursor : null
  } while (cursor)

  return coins
}

/**
 * Chooses the fewest, largest coins that together cover an amount.
 *
 * @param {OnChainCoin[]} coins - The candidate coin objects, in any order.
 * @param {bigint} amount - The value the selection must reach, in base units.
 * @param {number} [maxInputs] - The largest number of coins a single transaction may merge (default: 255).
 * @returns {CoinSelection} The chosen coins and the change they leave.
 * @throws {InsufficientCoinBalanceError} If all the coins together hold less than the amount.
 * @throws {RangeError} If covering the amount needs more coins than maxInputs allows.
 */
export function selectCoins (coins, amount, maxInputs = 255) {
  const total = coins.reduce((acc, coin) => acc + coin.balance, 0n)

  if (total < amount) {
    throw new InsufficientCoinBalanceError(coins[0]?.coinType ?? 'unknown', amount - total)
  }

  const sorted = [...coins].sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0))
  const chosen = []
  let sum = 0n

  for (const coin of sorted.slice(0, maxInputs)) {
    if (sum >= amount) break
    chosen.push(coin)
    sum += coin.balance
  }

  if (sum < amount) {
    throw new RangeError(`The amount can't be covered with at most ${maxInputs} coins; merge some coins first.`)
  }

  return { coins: chosen, change: sum - amount }
}

/**
 * Drops coins whose value is too small to be worth spending as inputs.
 *
 * @param {Array<OnChainCoin>} coins - The coin objects to filter.
 * @param {bigint} [dustThreshold] - Coins holding less than this many base units are discarded (default: 1_000n).
 * @returns {OnChainCoin[]} The coins worth keeping, in their original order.
 */
export function withoutDust (coins, dustThreshold = 1_000n) {
  return coins.filter(coin => coin.balance >= dustThreshold)
}

/**
 * Formats a balance in base units as a decimal string.
 *
 * @param {bigint} value - The amount to print, in base units.
 * @param {number} [decimals] - The number of fractional digits of the coin (default: 9).
 * @param {boolean} [trimZeros] - Whether trailing zeros after the decimal point are removed (default: true).
 * @returns {string} A human-readable amount such as '12.5'.
 */
export function formatUnits (value, decimals = 9, trimZeros = true) {
  const base = 10n ** BigInt(decimals)
  const whole = value / base
  let fraction = (value % base).toString().padStart(decimals, '0')

  if (trimZeros) {
    fraction = fraction.replace(/0+$/, '')
  }

  return fraction ? `${whole}.${fraction}` : whole.toString()
}

/**
 * Tells whether two object references point at the same version of the same object.
 *
 * @param {{ objectId: string, version: string, digest: string }} left - The first reference to compare.
 * @param {OnChainObjectRef} right - The second reference to compare.
 * @returns {boolean} True if identifier, version and digest are all equal.
 */
export function sameObjectRef (left, right) {
  return left.objectId === right.objectId && left.version === right.version && left.digest === right.digest
}

/**
 * Reads the latest reference of an owned object, for example after another transaction touched it.
 *
 * @param {SuiClient} client - The JSON-RPC client used to read the object.
 * @param {string} objectId - The 32-byte hex identifier of the object to refresh.
 * @param {string | null} [atVersion] - A past sequence number to read instead of the latest one (default: null).
 * @returns {Promise<OnChainObjectRef>} The identifier, version and digest the full node reports.
 */
export async function refreshObjectRef (client, objectId, atVersion = null) {
  const response = atVersion === null
    ? await client.getObject({ id: objectId })
    : await client.tryGetPastObject({ id: objectId, version: Number(atVersion) })

  const data = response.data ?? response.details

  return { objectId: data.objectId, version: data.version, digest: data.digest }
}
