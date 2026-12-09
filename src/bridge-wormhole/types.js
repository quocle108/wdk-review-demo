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

/** @typedef {import('@tetherto/wdk-wallet/protocols').BridgeOptions} BridgeOptions */

/**
 * The wormhole chain id of a network, which differs from its evm chain id.
 *
 * @typedef {number} WormholeChainId
 */

/**
 * A 32-byte address in wormhole's universal format, left padded for 20-byte evm addresses.
 *
 * @typedef {string} UniversalAddress
 */

/**
 * The settings a wormhole bridge protocol instance is created with.
 *
 * @typedef {Object} WormholeBridgeConfig
 * @property {WormholeChainId} sourceChain - The wormhole id of the chain the wallet account lives on.
 * @property {string} tokenBridgeAddress - The token bridge contract on the source chain.
 * @property {string} coreBridgeAddress - The core messaging contract on the source chain.
 * @property {string} [relayerAddress] - The automatic relayer, used when the user does not want to redeem manually.
 * @property {number | bigint} [bridgeMaxFee] - The largest fee, in base units of the native token, a bridge may cost.
 * @property {string} [guardianApiUrl] - The endpoint used to fetch signed VAAs.
 */

/**
 * The identifier of a wormhole message as it is emitted on chain.
 *
 * @typedef {Object} OnChainMessageId
 * @property {WormholeChainId} emitterChain - The chain that emitted the message.
 * @property {UniversalAddress} emitterAddress - The contract that emitted the message.
 * @property {bigint} sequence - The emitter's sequence number for the message.
 */

/**
 * A bridging path between two wormhole connected chains for one token.
 *
 * @typedef {Object} MultiChainTransferRoute
 * @property {WormholeChainId} fromChain - The chain the tokens leave.
 * @property {WormholeChainId} toChain - The chain the tokens arrive on.
 * @property {UniversalAddress} token - The token on the source chain.
 * @property {'manual' | 'automatic'} redeem - Whether the user or a relayer completes the transfer.
 */

/**
 * What a bridge call returns once the source chain transaction is mined.
 *
 * @typedef {Object} MultiChainTransferResult
 * @property {string} hash - The hash of the source chain transaction.
 * @property {bigint} fee - The fee paid on the source chain.
 * @property {OnChainMessageId} messageId - The wormhole message that carries the transfer.
 * @property {MultiChainTransferRoute} route - The route that was used.
 */

/**
 * A guardian signed verifiable action approval.
 *
 * @typedef {Object} SignedVaa
 * @property {number} version - The VAA format version, currently 1.
 * @property {number} guardianSetIndex - The guardian set that signed the VAA.
 * @property {string[]} signatures - The guardian signatures, one per signer.
 * @property {OnChainMessageId} messageId - The message being attested.
 * @property {string} payload - The hex encoded message payload.
 */

/**
 * The attestation of a token's metadata, needed before it can be bridged as a wrapped asset.
 *
 * @typedef {Object} OnChainAssetMeta
 * @property {UniversalAddress} tokenAddress - The original token.
 * @property {WormholeChainId} tokenChain - The chain where the original token lives.
 * @property {number} decimals - The decimals of the original token.
 * @property {string} symbol - The symbol, at most 32 bytes.
 * @property {string} name - The name, at most 32 bytes.
 */

/**
 * The status of a transfer as it moves across chains.
 *
 * @typedef {'sent' | 'attested' | 'redeemed' | 'refunded'} MultiChainTransferStatus
 */

export {}
