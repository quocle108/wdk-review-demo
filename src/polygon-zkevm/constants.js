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
/** @typedef {import('./types.js').MultiChainRoute} MultiChainRoute */
/** @typedef {import('./types.js').TypedDataPayload} TypedDataPayload */

/**
 * A chain that shares the unified bridge with polygon zkevm.
 *
 * @typedef {Object} AgglayerNetwork
 * @property {number} networkId - The id the unified bridge uses for the network, 0 being ethereum mainnet.
 * @property {number} chainId - The evm chain id of the network.
 * @property {string} name - A readable name for the network.
 */

/**
 * The chain id of polygon zkevm mainnet.
 *
 * @type {number}
 */
export const POLYGON_ZKEVM_CHAIN_ID = 1101

/**
 * The erc-4337 v0.7 entry point, deployed at the same address on every evm chain.
 *
 * @type {string}
 */
export const ENTRY_POINT_V07 = '0x0000000071727De22E5E9d8BAf0edAc6f37da032'

/**
 * The unified bridge contract of the agglayer.
 *
 * @type {string}
 */
export const UNIFIED_BRIDGE_ADDRESS = '0x2a3DD3EB832aF982ec71669E178424b10Dca2EDe'

/**
 * The bundler endpoints tried when the config does not provide one.
 *
 * @type {BundlerUrl[]}
 */
export const FALLBACK_BUNDLER_URLS = [
  'https://bundler.zkevm.example.org/rpc',
  'https://aa.polygon-zkevm.example.net/v1'
]

/**
 * The networks connected to polygon zkevm through the agglayer.
 *
 * @type {AgglayerNetwork[]}
 */
export const AGGLAYER_NETWORKS = [
  { networkId: 0, chainId: 1, name: 'ethereum' },
  { networkId: 1, chainId: 1101, name: 'polygon-zkevm' },
  { networkId: 3, chainId: 196, name: 'x-layer' }
]

/**
 * The route used when bridging ETH back to ethereum mainnet.
 *
 * @type {MultiChainRoute}
 */
export const DEFAULT_EXIT_ROUTE = Object.freeze({
  originNetwork: 1,
  destinationNetwork: 0,
  token: '0x0000000000000000000000000000000000000000',
  requiresClaim: true
})

/**
 * The message the wallet asks users to sign when proving ownership of an address.
 *
 * @type {TypedDataPayload}
 */
export const OWNERSHIP_PROOF_TEMPLATE = Object.freeze({
  domain: { name: 'WDK Ownership', version: '1', chainId: POLYGON_ZKEVM_CHAIN_ID },
  types: { Ownership: [{ name: 'account', type: 'address' }, { name: 'issuedAt', type: 'uint64' }] },
  primaryType: 'Ownership',
  message: {}
})
