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
 * The contract addresses of one compound v2 deployment.
 *
 * @typedef {Object} CompoundDeployment
 * @property {string} comptroller - The address of the comptroller (unitroller proxy).
 * @property {string} priceOracle - The address of the price oracle the comptroller uses.
 * @property {string} compToken - The address of the governance token paid out as rewards.
 * @property {string} lens - The address of the CompoundLens helper used for batched reads.
 */

/**
 * The extra gas added on top of an estimate for each kind of operation.
 *
 * @typedef {Object} GasBuffers
 * @property {bigint} supply - The buffer for mint calls.
 * @property {bigint} borrow - The buffer for borrow calls, which also run the comptroller's liquidity check.
 * @property {bigint} repay - The buffer for repayBorrow calls.
 * @property {bigint} withdraw - The buffer for redeem and redeemUnderlying calls.
 */

/**
 * The chain id of ethereum mainnet.
 *
 * @type {number}
 */
export const ETHEREUM_CHAIN_ID = 1

/**
 * The chain id of the sepolia test network.
 *
 * @type {number}
 */
export const SEPOLIA_CHAIN_ID = 11_155_111

/**
 * Known compound deployments, keyed by chain id.
 *
 * @type {Readonly<Record<number, CompoundDeployment>>}
 */
export const DEPLOYMENTS = Object.freeze({
  [ETHEREUM_CHAIN_ID]: {
    comptroller: '0x3d9819210A31b4961b30EF54bE2aeD79B9c9Cd3B',
    priceOracle: '0x50ce56A3239671Ab62f185704Caedf626352741e',
    compToken: '0xc00e94Cb662C3520282E6f5717214004A7f26888',
    lens: '0xdCbDb7306c6Ff46f77B349188dC18cEd9DF30299'
  }
})

/**
 * The fixed-point scale compound uses for exchange rates, collateral factors and prices (1e18).
 *
 * @type {bigint}
 */
export const EXP_SCALE = 10n ** 18n

/**
 * Half of {@link EXP_SCALE}, used to round products to the nearest unit instead of truncating.
 *
 * @internal
 * @type {bigint}
 */
export const HALF_EXP_SCALE = EXP_SCALE / 2n

/**
 * The number of blocks per year assumed by compound v2's per-block rate model (12-second blocks).
 *
 * @type {number}
 */
export const BLOCKS_PER_YEAR = 2_628_000

/**
 * Every cToken has 8 decimals, regardless of the decimals of its underlying.
 *
 * @type {number}
 */
export const CTOKEN_DECIMALS = 8

/**
 * Gas added to each estimate before sending. The comptroller's hooks make estimates drift when other users
 * touch the same market in the same block.
 *
 * @type {GasBuffers}
 */
export const GAS_BUFFERS = Object.freeze({ supply: 25_000n, borrow: 60_000n, repay: 30_000n, withdraw: 45_000n })

/**
 * The amount passed to repayBorrow to repay the whole outstanding balance, including interest accrued in the
 * same block.
 *
 * @type {bigint}
 */
export const REPAY_MAX = 2n ** 256n - 1n

/**
 * The fraction of the remaining borrow capacity the module lets a caller use in a single borrow, as a safety
 * margin against price moves (95%).
 *
 * @type {number}
 */
export const MAX_BORROW_UTILIZATION = 0.95

/**
 * The oldest oracle update, in seconds, the module trusts before it refuses to quote.
 *
 * @type {number}
 */
export const MAX_PRICE_AGE_SECONDS = 3_600

/**
 * The error codes from compound's ErrorReporter, indexed by numeric code. They show up in Failure events when
 * an action fails without reverting.
 *
 * @type {string[]}
 */
export const COMPTROLLER_ERROR_LABELS = [
  'NO_ERROR',
  'UNAUTHORIZED',
  'COMPTROLLER_MISMATCH',
  'INSUFFICIENT_SHORTFALL',
  'INSUFFICIENT_LIQUIDITY',
  'INVALID_CLOSE_FACTOR',
  'INVALID_COLLATERAL_FACTOR',
  'INVALID_LIQUIDATION_INCENTIVE',
  'MARKET_NOT_ENTERED',
  'MARKET_NOT_LISTED',
  'MARKET_ALREADY_LISTED',
  'MATH_ERROR',
  'NONZERO_BORROW_BALANCE',
  'PRICE_ERROR',
  'REJECTION',
  'SNAPSHOT_ERROR',
  'TOO_MANY_ASSETS',
  'TOO_MUCH_REPAY'
]

/**
 * The numeric code compound returns for a successful call.
 *
 * @type {number}
 */
export const NO_ERROR = 0

/**
 * The address of the native-asset market on mainnet (cETH). It's minted with msg.value instead of an erc-20
 * transfer, so the module treats it separately.
 *
 * @internal
 * @type {string}
 */
export const CETH_ADDRESS = '0x4Ddc2D193948926D02f9B1fE9e1daa0718270ED5'

/**
 * The sentinel the module uses for the native asset wherever a token address is expected.
 *
 * @type {string}
 */
export const NATIVE_TOKEN = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE'
