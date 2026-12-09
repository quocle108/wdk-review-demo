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
 * The cToken functions the module calls to move funds in and out of a market. Each one returns a compound
 * error code rather than reverting on most failures.
 *
 * @type {string[]}
 */
export const CTOKEN_WRITE_ABI = [
  'function mint(uint256 mintAmount) returns (uint256)',
  'function redeem(uint256 redeemTokens) returns (uint256)',
  'function redeemUnderlying(uint256 redeemAmount) returns (uint256)',
  'function borrow(uint256 borrowAmount) returns (uint256)',
  'function repayBorrow(uint256 repayAmount) returns (uint256)',
  'function repayBorrowBehalf(address borrower, uint256 repayAmount) returns (uint256)'
]

/**
 * The read-only cToken functions used to compute balances and rates.
 *
 * @type {string[]}
 */
export const CTOKEN_VIEW_ABI = [
  'function underlying() view returns (address)',
  'function balanceOf(address owner) view returns (uint256)',
  'function balanceOfUnderlying(address owner) returns (uint256)',
  'function borrowBalanceStored(address account) view returns (uint256)',
  'function exchangeRateStored() view returns (uint256)',
  'function supplyRatePerBlock() view returns (uint256)',
  'function borrowRatePerBlock() view returns (uint256)',
  'function getCash() view returns (uint256)',
  'function totalBorrows() view returns (uint256)',
  'function totalReserves() view returns (uint256)',
  'function reserveFactorMantissa() view returns (uint256)',
  'function getAccountSnapshot(address account) view returns (uint256, uint256, uint256, uint256)'
]

/**
 * The events a cToken emits. The module decodes Failure to explain silent errors, and Mint/Borrow to report
 * the amounts that actually moved.
 *
 * @internal
 * @type {string[]}
 */
export const CTOKEN_EVENTS_ABI = [
  'event Failure(uint256 error, uint256 info, uint256 detail)',
  'event Mint(address minter, uint256 mintAmount, uint256 mintTokens)',
  'event Redeem(address redeemer, uint256 redeemAmount, uint256 redeemTokens)',
  'event Borrow(address borrower, uint256 borrowAmount, uint256 accountBorrows, uint256 totalBorrows)',
  'event RepayBorrow(address payer, address borrower, uint256 repayAmount, uint256 accountBorrows, uint256 totalBorrows)'
]

/**
 * The full cToken interface the module needs, merged from the write, view and event fragments.
 *
 * @type {string[]}
 */
export const CTOKEN_ABI = [...CTOKEN_WRITE_ABI, ...CTOKEN_VIEW_ABI, ...CTOKEN_EVENTS_ABI]

/**
 * The payable mint and repay functions of the native-asset market, which take the amount in msg.value.
 *
 * @type {string[]}
 */
export const CETHER_ABI = [
  'function mint() payable',
  'function repayBorrow() payable',
  'function repayBorrowBehalf(address borrower) payable',
  ...CTOKEN_VIEW_ABI
]

/**
 * The erc-20 subset needed to check and grant allowances to a cToken.
 *
 * @type {string[]}
 */
export const ERC20_ABI = [
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function balanceOf(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)'
]

/**
 * The 4-byte selector of the cToken Failure event's topic, precomputed so logs can be filtered without
 * building an interface.
 *
 * @internal
 * @type {string}
 */
export const FAILURE_EVENT_TOPIC = '0x45b96fe442630264581b197e84bbada861235052c5a1aadfff9ea4e40a969aa0'

/**
 * The CompoundLens helpers used to read every market's metadata in one call.
 *
 * @type {string[]}
 */
export const COMPOUND_LENS_ABI = [
  'function cTokenMetadataAll(address[] cTokens) returns (tuple(address cToken, uint256 exchangeRateCurrent, uint256 supplyRatePerBlock, uint256 borrowRatePerBlock, uint256 reserveFactorMantissa, uint256 totalBorrows, uint256 totalReserves, uint256 totalSupply, uint256 totalCash, bool isListed, uint256 collateralFactorMantissa, address underlyingAssetAddress, uint256 cTokenDecimals, uint256 underlyingDecimals)[])',
  'function cTokenBalancesAll(address[] cTokens, address account) returns (tuple(address cToken, uint256 balanceOf, uint256 borrowBalanceCurrent, uint256 balanceOfUnderlying, uint256 tokenBalance, uint256 tokenAllowance)[])',
  'function getCompBalanceMetadataExt(address comp, address comptroller, address account) returns (tuple(uint256 balance, uint256 votes, address delegate, uint256 allocated))'
]

/**
 * Function names that the module treats as state-changing on a cToken. Used to decide whether a call needs a
 * signer or can go through a plain provider.
 *
 * @type {ReadonlySet<string>}
 */
export const CTOKEN_MUTATING_FUNCTIONS = new Set(['mint', 'redeem', 'redeemUnderlying', 'borrow', 'repayBorrow', 'repayBorrowBehalf', 'balanceOfUnderlying'])

/**
 * The gas budget the module assumes for reading a full lens snapshot through eth_call; lens functions aren't
 * view, so providers need an explicit limit.
 *
 * @type {bigint}
 */
export const LENS_CALL_GAS_LIMIT = 30_000_000n
