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

/**
 * A network passphrase paired with the Horizon and Soroban RPC endpoints that serve it.
 *
 * @typedef {Object} StellarNetworkPreset
 * @property {string} passphrase - The passphrase mixed into every transaction hash signed for this network.
 * @property {string} horizonUrl - The base url of the public Horizon instance.
 * @property {string} sorobanRpcUrl - The base url of the public Soroban RPC instance.
 */

/**
 * The number of stroops in one lumen. Every amount travels on the wire as an integer count of stroops.
 *
 * @type {bigint}
 */
export const STROOPS_PER_LUMEN = 10_000_000n

/**
 * The number of decimal places Stellar uses for every asset, native or issued.
 *
 * @type {number}
 */
export const ASSET_DECIMALS = 7

/**
 * The base reserve, in stroops, that the network currently locks for every ledger entry an account owns.
 * An account must keep (2 + subentries) times this value as its minimum balance.
 *
 * @type {bigint}
 */
export const BASE_RESERVE_STROOPS = 5_000_000n

/**
 * The inclusion fee, in stroops, offered per operation when the caller does not ask for a specific fee.
 *
 * @type {number}
 */
export const DEFAULT_BASE_FEE = 100

/**
 * The upper limit Horizon enforces on the `limit` query parameter of any paginated collection.
 *
 * @type {number}
 */
export const HORIZON_MAX_PAGE_SIZE = 200

/**
 * The ledger entry type codes that count as subentries toward an account's reserve.
 *
 * @type {string[]}
 */
export const SUBENTRY_KINDS = ['trustline', 'offer', 'data', 'signer']

/**
 * The longest asset code accepted by the `credit_alphanum4` asset type.
 *
 * @internal
 * @type {number}
 */
export const ALPHANUM4_MAX_LENGTH = 4

/**
 * The longest asset code accepted by the `credit_alphanum12` asset type.
 *
 * @internal
 * @type {number}
 */
export const ALPHANUM12_MAX_LENGTH = 12

/**
 * The public networks this module knows how to reach without extra configuration, keyed by their short name.
 *
 * @type {Record<string, StellarNetworkPreset>}
 */
export const NETWORK_PRESETS = Object.freeze({
  mainnet: {
    passphrase: 'Public Global Stellar Network ; September 2015',
    horizonUrl: 'https://horizon.stellar.org',
    sorobanRpcUrl: 'https://soroban-rpc.mainnet.stellar.gateway.fm'
  },
  testnet: {
    passphrase: 'Test SDF Network ; September 2015',
    horizonUrl: 'https://horizon-testnet.stellar.org',
    sorobanRpcUrl: 'https://soroban-testnet.stellar.org'
  }
})

/**
 * The SLIP-0010 derivation path prefix for Stellar keys; the account index is appended as the last hardened level.
 *
 * @type {string}
 */
export const BIP_44_STELLAR_PREFIX = "m/44'/148'"

/**
 * How long, in seconds, a built transaction stays valid before its time bounds expire.
 *
 * @type {number}
 */
export const DEFAULT_TIMEOUT_SECONDS = 180

/**
 * A regular expression that matches a well-formed G-address (ed25519 public key in strkey form).
 *
 * @internal
 * @type {RegExp}
 */
export const ACCOUNT_ID_PATTERN = /^G[A-Z2-7]{55}$/

/**
 * A regular expression that matches a well-formed C-address (Soroban contract id in strkey form).
 *
 * @internal
 * @type {RegExp}
 */
export const CONTRACT_ID_PATTERN = /^C[A-Z2-7]{55}$/
