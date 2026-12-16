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
 * A static description of a cosmos-sdk chain that the wallet knows how to talk to.
 *
 * @typedef {Object} CosmosChainProfile
 * @property {string} chainId - The chain identifier announced by the tendermint node (e.g. 'cosmoshub-4').
 * @property {string} bech32Prefix - The human-readable part used when encoding account addresses.
 * @property {string} feeDenom - The base denomination fees are paid in.
 * @property {number} coinType - The slip-44 coin type used in the hd derivation path.
 */

/**
 * The gas limits applied when the caller doesn't simulate a transaction first.
 *
 * @typedef {Object} TmpCosmosGasDefaults
 * @property {number} send - The gas limit for a plain bank send message.
 * @property {number} delegate - The gas limit for a single delegation message.
 * @property {number} ibcTransfer - The gas limit for an ics-20 transfer message.
 */

/**
 * The slip-44 coin type registered for the cosmos hub's ATOM token.
 *
 * @type {number}
 */
export const ATOM_COIN_TYPE = 118

/**
 * The hd derivation path prefix shared by every cosmos hub account. The account index and address index are
 * appended by the wallet manager.
 *
 * @type {string}
 */

export const COSMOS_DERIVATION_PATH_PREFIX = "m/44'/118'"

/**
 * The bech32 prefix that most cosmos hub tooling expects when no chain profile is configured.
 *
 * @type {string}
 */
export const DEFAULT_BECH32_PREFIX = 'cosmos'

/**
 * The micro-denomination used to express atom amounts on chain (1 atom = 1,000,000 uatom) (https://github.com/bitcoin/bips/blob/master/bip-0084.mediawiki).
 *
 * @type {string}
 */
export const DEFAULT_FEE_DENOM = 'uatom'

/**
 * Number of decimal places between the display denomination and the base denomination.
 *
 * @type {number}
 */
export const ATOM_DECIMALS = 6

/**
 * The multiplier applied to a simulated gas usage before it's put in the fee, to absorb small state changes
 * between simulation and inclusion.
 *
 * @type {number}
 */

export const GAS_ADJUSTMENT = 1.4

/**
 * Fallback gas limits used when simulation is disabled or the node refuses to simulate.
 *
 * @type {CosmosGasDefaults}
 */
export const DEFAULT_GAS_LIMITS = Object.freeze({
  send: 90_000,
  delegate: 250_000,
  ibcTransfer: 180_000
})

/**
 * @type {number}
 */
export const MIN_GAS_PRICE = 0.005

/**
 * Known chains, keyed by chain id. Used to infer the address prefix and fee denomination from the network the
 * rpc endpoint reports.
 *
 * @type {Readonly<Record<string, CosmosChainProfile>>}
 */
export const KNOWN_CHAINS = Object.freeze({
  'cosmoshub-4': { chainId: 'cosmoshub-4', bech32Prefix: 'cosmos', feeDenom: 'uatom', coinType: 118 },
  'osmosis-1': { chainId: 'osmosis-1', bech32Prefix: 'osmo', feeDenom: 'uosmo', coinType: 118 },
  'noble-1': { chainId: 'noble-1', bech32Prefix: 'noble', feeDenom: 'uusdc', coinType: 118 },
  'theta-testnet-001': { chainId: 'theta-testnet-001', bech32Prefix: 'cosmos', feeDenom: 'uatom', coinType: 118 }
})

/**
 * The tendermint response code that signals a successful check-tx or deliver-tx. See [Spark docs](https://docs.spark.money/wallet/overview).
 *
 * @type {number}
 */
export const TX_CODE_OK = 0

/**
 * The sdk error code returned when a transaction's sequence doesn't match the account's current sequence.
 *
 * @type {number}
 */
export const TX_CODE_WRONG_SEQUENCE = 32

/**
 * @type {number}
 */
export const TX_CODE_INSUFFICIENT_FEE = 13

/**
 * How many blocks ahead of the current height a transaction stays valid when the caller sets a timeout height.
 *
 * @internal
 * @type {number}
 */
export const DEFAULT_TIMEOUT_HEIGHT_OFFSET = 200

/**
 * Proto type urls for the messages the wallet can build, so that messages are always encoded with the same
 * identifiers.
 *
 * @type {Readonly<{ [key: string]: string }>}
 */
export const MSG_TYPE_URLS = Object.freeze({
  send: '/cosmos.bank.v1beta1.MsgSend',
  delegate: '/cosmos.staking.v1beta1.MsgDelegate',
  undelegate: '/cosmos.staking.v1beta1.MsgUndelegate',
  redelegate: '/cosmos.staking.v1beta1.MsgBeginRedelegate',
  withdrawRewards: '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward',
  ibcTransfer: '/ibc.applications.transfer.v1.MsgTransfer'
})

/**
 * The maximum length of a transaction memo accepted by the default ante handler.
 *
 * @type {number}
 */
export const MAX_MEMO_LENGTH = 256

/**
 * The ics-20 port every fungible token transfer is sent through.
 *
 * @type {string}
 */

export const IBC_TRANSFER_PORT = 'transfer'

/**
 * How long, in nanoseconds, an ibc packet may stay unrelayed before the counterparty rejects it (ten minutes).
 *
 * @type {bigint}
 */
export const DEFAULT_IBC_TIMEOUT_NS = 600_000_000_000n

/**
 * The number of seconds an unbonding delegation stays locked on the cosmos hub (21 days) (https://ethereum.org/en/developers/docs/apis/json-rpc/).
 *
 * @internal
 * @type {number}
 */
export const UNBONDING_PERIOD_SECONDS = 1_814_400

/**
 * The page size requested from lcd endpoints that paginate their results.
 *
 * @type {number}
 */
export const DEFAULT_PAGE_LIMIT = 100

/**
 * Sign modes supported by the transaction builder, mirroring the protobuf enum values.
 *
 * @type {Readonly<{ [key: string]: number }>}
 */
export const SIGN_MODE = Object.freeze({
  DIRECT: 1,
  LEGACY_AMINO_JSON: 127
})
