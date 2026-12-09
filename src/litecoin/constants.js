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

/** @typedef {import('bitcoinjs-lib').Network} Network */

/**
 * The fee rates used when the electrum server can't produce an estimate.
 *
 * @typedef {Object} LitecoinFallbackFees
 * @property {bigint} slow - The rate for a confirmation within a day, in litoshis per virtual byte.
 * @property {bigint} normal - The rate for a confirmation within the next few blocks.
 * @property {bigint} fast - The rate for a confirmation in the next block.
 */

/**
 * Dust thresholds by script type.
 *
 * @typedef {Object} LitecoinDustLimits
 * @property {bigint} p2pkh - The smallest relayable legacy output, in litoshis.
 * @property {bigint} p2wpkh - The smallest relayable native segwit output, in litoshis.
 * @property {bigint} p2tr - The smallest relayable taproot output, in litoshis.
 */

/**
 * The litecoin mainnet parameters in the shape bitcoinjs-lib expects. Litecoin uses its own version bytes and
 * the 'ltc' bech32 prefix.
 *
 * @type {Network}
 */
export const LITECOIN_MAINNET = Object.freeze({
  messagePrefix: '\x19Litecoin Signed Message:\n',
  bech32: 'ltc',
  bip32: { public: 0x019da462, private: 0x019d9cfe },
  pubKeyHash: 0x30,
  scriptHash: 0x32,
  wif: 0xb0
})

/**
 * The litecoin testnet4 parameters. Addresses use the 'tltc' bech32 prefix.
 *
 * @type {Network}
 */
export const LITECOIN_TESTNET = Object.freeze({
  messagePrefix: '\x19Litecoin Signed Message:\n',
  bech32: 'tltc',
  bip32: { public: 0x0436f6e1, private: 0x0436ef7d },
  pubKeyHash: 0x6f,
  scriptHash: 0x3a,
  wif: 0xef
})

/**
 * The slip-44 coin type registered for litecoin.
 *
 * @type {number}
 */
export const LITECOIN_COIN_TYPE = 2

/**
 * The bip-84 purpose used for native segwit accounts, which is what the wallet derives by default.
 *
 * @type {number}
 */
export const BIP84_PURPOSE = 84

/**
 * The derivation path prefix for native segwit litecoin accounts; the account and address indices follow.
 *
 * @type {string}
 */
export const BIP84_LTC_PATH_PREFIX = "m/84'/2'"

/**
 * The number of litoshis in one litecoin.
 *
 * @type {bigint}
 */
export const LITOSHIS_PER_LTC = 100_000_000n

/**
 * Output values below these amounts are considered dust and are never created by the wallet.
 *
 * @type {LitecoinDustLimits}
 */
export const DUST_LIMITS = Object.freeze({ p2pkh: 5_460n, p2wpkh: 2_940n, p2tr: 3_300n })

/**
 * Fee rates used when estimation fails. Litecoin blocks are cheap, so these stay close to the relay minimum.
 *
 * @type {LitecoinFallbackFees}
 */
export const FALLBACK_FEE_RATES = Object.freeze({ slow: 1n, normal: 2n, fast: 5n })

/**
 * The minimum relay fee rate accepted by litecoin core nodes, in litoshis per virtual byte.
 *
 * @type {bigint}
 */
export const MIN_RELAY_FEE_RATE = 1n

/**
 * The number of address indices scanned past the last used one before the wallet stops looking for funds.
 *
 * @type {number}
 */
export const DEFAULT_GAP_LIMIT = 20

/**
 * The average time between litecoin blocks, used to turn a confirmation target into an expected wait.
 *
 * @internal
 * @type {number}
 */
export const TARGET_BLOCK_TIME_SECONDS = 150

/**
 * The number of confirmations after which a coinbase output may be spent.
 *
 * @type {number}
 */
export const COINBASE_MATURITY = 100

/**
 * The sequence number that opts a transaction into replace-by-fee.
 *
 * @type {number}
 */
export const RBF_SEQUENCE = 0xfffffffd

/**
 * The largest standard transaction weight a node relays.
 *
 * @internal
 * @type {number}
 */
export const MAX_STANDARD_TX_WEIGHT = 400_000

/**
 * Error codes returned by litecoin core's sendrawtransaction, mapped to the names the wallet reports.
 *
 * @type {Readonly<Record<number, string>>}
 */
export const RPC_ERROR_CODES = Object.freeze({
  [-25]: 'missing-inputs',
  [-26]: 'rejected',
  [-27]: 'already-in-chain'
})
