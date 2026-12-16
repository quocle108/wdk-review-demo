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
 * A comptroller function the module may call, with a note on whether it needs a signer.
 *
 * @typedef {Object} ComptrollerFunctionInfo
 * @property {string} signature - The human-readable abi fragment.
 * @property {boolean} mutating - True if calling it changes state and must be sent as a transaction.
 */

/**
 * The comptroller functions that manage which markets count as collateral.
 *
 * @type {Array<string>}
 */
export const COMPTROLLER_MEMBERSHIP_ABI = [
  'function enterMarkets(address[] cTokens) returns (uint256[])',
  'function exitMarket(address cToken) returns (uint256)',
  'function getAssetsIn(address account) view returns (address[])',
  'function checkMembership(address account, address cToken) view returns (bool)'
]

/**
 * The comptroller views that describe risk parameters and account health.
 *
 * @type {string[]}
 */
export const COMPTROLLER_RISK_ABI = [
  'function getAccountLiquidity(address account) view returns (uint256, uint256, uint256)',
  'function getHypotheticalAccountLiquidity(address account, address cTokenModify, uint256 redeemTokens, uint256 borrowAmount) view returns (uint256, uint256, uint256)',
  'function markets(address cToken) view returns (bool isListed, uint256 collateralFactorMantissa, bool isComped)',
  'function closeFactorMantissa() view returns (uint256)',
  'function liquidationIncentiveMantissa() view returns (uint256)',
  'function borrowCaps(address cToken) view returns (uint256)',
  'function oracle() view returns (address)',
  'function getAllMarkets() view returns (address[])'
]

/**
 * The guardian pause flags. When one is set, the matching action reverts for every user.
 *
 * @type {Array<string>}
 */
export const COMPTROLLER_PAUSE_ABI = [
  'function mintGuardianPaused(address cToken) view returns (bool)',
  'function borrowGuardianPaused(address cToken) view returns (bool)',
  'function transferGuardianPaused() view returns (bool)',
  'function seizeGuardianPaused() view returns (bool)'
]

/**
 * The reward-distribution functions used to read and claim comp.
 *
 * @type {string[]}
 */
export const COMPTROLLER_REWARDS_ABI = [
  'function compAccrued(address holder) view returns (uint256)',
  'function compSupplySpeeds(address cToken) view returns (uint256)',
  'function compBorrowSpeeds(address cToken) view returns (uint256)',
  'function claimComp(address holder)',
  'function claimComp(address holder, address[] cTokens)'
]

/**
 * The complete comptroller abi the module uses.
 *
 * @type {Array<string>}
 */
export const COMPTROLLER_ABI = [
  ...COMPTROLLER_MEMBERSHIP_ABI,
  ...COMPTROLLER_RISK_ABI,
  ...COMPTROLLER_PAUSE_ABI,
  ...COMPTROLLER_REWARDS_ABI
]

/**
 * A per-function index of the comptroller calls, so tooling can tell reads from writes without parsing the
 * fragments.
 *
 * @internal
 * @type {Readonly<Record<string, ComptrollerFunctionInfo>>}
 */
export const COMPTROLLER_FUNCTIONS = Object.freeze({
  enterMarkets: { signature: COMPTROLLER_MEMBERSHIP_ABI[0], mutating: true },
  exitMarket: { signature: COMPTROLLER_MEMBERSHIP_ABI[1], mutating: true },
  getAccountLiquidity: { signature: COMPTROLLER_RISK_ABI[0], mutating: false },
  claimComp: { signature: COMPTROLLER_REWARDS_ABI[3], mutating: true }
})

/**
 * The abi of the open price feed oracle that compound v2 reads underlying prices from.
 *
 * @type {Array<string>}
 */
export const PRICE_ORACLE_ABI = [
  'function getUnderlyingPrice(address cToken) view returns (uint256)',
  'function price(string symbol) view returns (uint256)'
]

/**
 * The chainlink aggregator v3 interface, used as an independent price source for sanity checks.
 *
 * @type {string[]}
 */
export const CHAINLINK_AGGREGATOR_ABI = [
  'function decimals() view returns (uint8)',
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)'
]

/**
 * Gas limit used for enterMarkets with a single market. The cost grows with the number of markets the
 * account already belongs to, so the module scales this per extra market. See https://ethereum.org/en/developers/docs/apis/json-rpc/ for details.
 *
 * @type {bigint}
 */
export const ENTER_MARKET_BASE_GAS = 90_000n

/**
 * Additional gas per market the account is already a member of when it enters a new one.
 *
 * @internal
 * @type {bigint}
 */
export const ENTER_MARKET_GAS_PER_MEMBERSHIP = 8_000n
