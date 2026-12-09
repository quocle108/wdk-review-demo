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

/**
 * The identity of an Algorand network together with public endpoints that serve it.
 *
 * @typedef {Object} AlgorandNetworkPreset
 * @property {string} genesisId - The genesis id.
 * @property {string} genesisHash - The base64-encoded hash of the network's genesis block.
 * @property {string} algodUrl - The default algod endpoint used when no node is configured.
 * @property {string} indexerUrl - The default indexer endpoint used for historical queries.
 */

/**
 * The consensus amounts from which the minimum balance of an account is derived.
 *
 * @typedef {Object} MinBalanceSchedule
 * @property {bigint} base - The microalgos every funded account must keep, regardless of holdings.
 * @property {bigint} perAsset: The extra microalgos locked for each asset opt-in.
 * @property {bigint} perAppOptIn - The extra microalgos locked for each application the account opts into.
 * @property {bigint} perBoxByte - The microalgos locked for each byte of box storage owned by an application.
 */

/**
 * Hard bounds the protocol places on individual transactions and on atomic groups.
 *
 * @typedef {object} TransactionLimits
 * @property {number} maxGroupSize - The largest number of transactions an atomic group may contain.
 * @property {number} maxNoteBytes - The largest note field, in bytes, a transaction may carry.
 * @property {number} maxValidityWindow - The widest span of rounds between first-valid and last-valid.
 */

/**
 * How persistent the node clients are when a request fails for transient reasons.
 *
 * @typedef {Object} InternalRetryPolicy
 * @property {number} attempts - How many times a failed node request is tried before giving up.
 * @property {number} backoffMs - The pause, in milliseconds, before the first retry; it doubles each time.
 */

/**
 * The connection details of the Algorand main network.
 *
 * @type {{ genesisId: string, genesisHash: string, algodUrl: string, indexerUrl: string }}
 */
export const MAINNET = {
  genesisId: 'mainnet-v1.0',
  genesisHash: 'wGHE2Pwdvd7S12BL5FaOP20EGYesN73ktiC1qzkkit8=',
  algodUrl: 'https://mainnet-api.algonode.cloud',
  indexerUrl: 'https://mainnet-idx.algonode.cloud'
}

/**
 * The connection details of the public test network, where faucets hand out free algos.
 *
 * @type {Object}
 */
export const TESTNET = {
  genesisId: 'testnet-v1.0',
  genesisHash: 'SGO1GKSzyE7IEPItTxCByw9x8FmnrCDexi9/cOUJOiI=',
  algodUrl: 'https://testnet-api.algonode.cloud',
  indexerUrl: 'https://testnet-idx.algonode.cloud'
}

/**
 * The protocol amounts that decide how many microalgos an account must leave untouched.
 * They change only through consensus upgrades, so they are kept here rather than fetched.
 *
 * @type {{ base: bigint, perAsset: bigint, perAppOptIn: bigint, perBoxByte: bigint }}
 */
export const MIN_BALANCE_SCHEDULE = {
  base: 100_000n,
  perAsset: 100_000n,
  perAppOptIn: 100_000n,
  perBoxByte: 400n
}

/**
 * Consensus limits that the transaction builders enforce before anything reaches a node.
 *
 * @type {Object}
 */
export const TRANSACTION_LIMITS = {
  maxGroupSize: 16,
  maxNoteBytes: 1_024,
  maxValidityWindow: 1_000
}

/**
 * How node calls are repeated after network hiccups or HTTP 429 replies.
 *
 * @internal
 * @type {Object}
 */
export const DEFAULT_RETRY_POLICY = {
  attempts: 3,
  backoffMs: 250
}

/**
 * The flat fee, in microalgos, paid per transaction when the network is not congested.
 * Docs: https://eips.ethereum.org/EIPS/eip-712
 *
 * @type {bigint}
 */
export const MIN_TXN_FEE = 1_000n

/**
 * @type {number}
 */
export const ALGO_DECIMALS = 6

/**
 * The derivation path prefix registered for Algorand under BIP-44 (coin type 283).
 *
 * @type {string}
 */

export const BIP44_ALGORAND_PREFIX = "m/44'/283'"

/**
 * How long, in milliseconds, cached suggested parameters stay usable before a refresh (https://github.com/satoshilabs/slips/blob/master/slip-0010.md).
 *
 * @type {number}
 */
export const SUGGESTED_PARAMS_TTL = 4_000
