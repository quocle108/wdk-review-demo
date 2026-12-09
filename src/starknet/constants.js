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

/** @typedef {import('./types.js').BundlerUrl} BundlerUrl */
/** @typedef {import('./types.js').TypedDataDomainConfig} TypedDataDomainConfig */
/** @typedef {import('./types.js').MultiChainTokenEntry} MultiChainTokenEntry */

/**
 * The addresses of the fee-capable tokens deployed on one starknet network.
 *
 * @typedef {Object} OnChainContractSet
 * @property {string} strk - The STRK fee token contract.
 * @property {string} eth - The bridged ETH contract.
 * @property {string} usdt - The bridged USDt contract.
 */

/**
 * The account class hash deployed for new wallets, an OpenZeppelin account v0.14.
 *
 * @type {string}
 */
export const DEFAULT_ACCOUNT_CLASS_HASH = '0x061dac032f228abef9c6626f995015233097ae253a7f72d68552db02f2971b8f'

/**
 * The fee token addresses on starknet mainnet.
 *
 * @type {OnChainContractSet}
 */
export const MAINNET_TOKENS = {
  strk: '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d',
  eth: '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7',
  usdt: '0x068f5c6a61780768455de69077e07e89787839bf8166decfbf92b645209c0fb8'
}

/**
 * The public paymaster used when the wallet config does not name one.
 *
 * @type {BundlerUrl}
 */
export const DEFAULT_PAYMASTER_URL = 'https://starknet.paymaster.avnu.fi'

/**
 * The domain the wallet uses when it signs plain messages for itself.
 *
 * @type {TypedDataDomainConfig}
 */
export const WALLET_SIGNING_DOMAIN = Object.freeze({
  name: 'wdk-wallet-starknet',
  version: '1',
  chainId: 'SN_MAIN',
  revision: 1
})

/**
 * The tokens shipped with the wallet that exist on more than one network.
 *
 * @type {MultiChainTokenEntry[]}
 */
export const BUILTIN_MULTI_CHAIN_TOKENS = [
  {
    symbol: 'USDT',
    starknetAddress: MAINNET_TOKENS.usdt,
    counterparts: { ethereum: '0xdac17f958d2ee523a2206206994597c13d831ec7' },
    decimals: 6
  },
  {
    symbol: 'ETH',
    starknetAddress: MAINNET_TOKENS.eth,
    counterparts: { ethereum: '0x0000000000000000000000000000000000000000' },
    decimals: 18
  }
]

/**
 * The magic felt returned by is_valid_signature for a valid signature, 'VALID' as a short string.
 *
 * @type {string}
 */
export const VALID_SIGNATURE_MAGIC = '0x56414c4944'

/**
 * The upper bound on the number of calls packed into one multicall.
 *
 * @type {number}
 */
export const MAX_MULTICALL_SIZE = 64
