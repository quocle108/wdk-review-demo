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

/** @typedef {import('starknet').TypedData} TypedData */
/** @typedef {import('starknet').Call} StarknetCall */

/**
 * The url of a starknet paymaster that bundles sponsored calls, written as an https endpoint.
 *
 * @typedef {string} Bundlerurl
 */

/**
 * The settings shared by every account a starknet wallet manager derives.
 *
 * @typedef {Object} StarknetWalletConfig
 * @property {string} [provider] - The json-rpc endpoint of a starknet full node.
 * @property {string} [feeTokenAddress] - The erc-20 used to pay fees; STRK when omitted.
 * @property {BundlerUrl} [paymasterUrl] - Where sponsored user operations are sent for execution.
 * @property {string} [accountClassHash] - The class hash used when deploying new accounts.
 * @property {number | bigint} [transferMaxFee] - An upper bound on the fee any transfer may pay.
 */

/**
 * An operation the paymaster executes on behalf of the account through outside execution.
 *
 * @typedef {Object} SponsoredUserOperation
 * @property {string} id - The tracking id the paymaster assigned to the request.
 * @property {Array<StarknetCall>} calls - The calls that will run inside the account.
 * @property {TypedData} typedData - The SNIP-9 outside-execution document the account must sign.
 * @property {string[]} [signature] - The account signature, present once signed.
 * @property {string | undefined} gasToken - The token that refunds the paymaster, if sponsorship is partial.
 */

/**
 * What the paymaster reports back after relaying a user operation.
 *
 * @typedef {Object} UserOperationReceipt
 * @property {string} trackingId - The identifier that can be polled on the paymaster.
 * @property {string} transactionHash - The hash of the invoke transaction the relayer submitted.
 * @property {bigint} gasTokenCharged - How much of the gas token the account paid back.
 */

/**
 * The lifecycle stage of a sponsored operation as tracked by the paymaster.
 *
 * @typedef {'pending' | 'submitted' | 'accepted' | 'reverted'} UseroperationStatus
 */

/**
 * The identifiers that locate a starknet transaction on chain.
 *
 * @typedef {Object} OnChainLocation
 * @property {string} blockHash - The hash of the containing block.
 * @property {number} blockNumber - The height of the containing block.
 * @property {number} index - The position of the transaction within the block.
 */

/**
 * The SNIP-12 domain used when the wallet signs on behalf of an application.
 *
 * @typedef {Object} TypeddataDomainConfig
 * @property {string} name - The name of the dapp requesting the signature.
 * @property {string} version - The version string of the dapp's message schema.
 * @property {string} chainId - The short-string encoded chain id, e.g. SN_MAIN.
 * @property {number} [revision] - The SNIP-12 revision, 0 for legacy pedersen hashing and 1 for poseidon.
 */

/**
 * Describes where a starknet asset also exists on other networks, used by the multi-chain token list.
 *
 * @typedef {Object} MultiChainTokenEntry
 * @property {string} symbol - The ticker shown to users.
 * @property {string} starknetAddress - The token contract on starknet.
 * @property {Record<string, string>} counterparts - The same token on other networks, keyed by chain name.
 * @property {number} decimals - The number of decimals shared by every deployment.
 */

/**
 * Controls how an undeployed account contract is put on chain with deploy_account.
 *
 * @typedef {object} AccountDeploymentOptions
 * @property {string} [classHash] - The account class to deploy; the wallet default when absent.
 * @property {string} [salt] - The salt used by deploy_account.
 * @property {boolean} [sponsored] - Whether the paymaster pays for the deployment.
 */

/**
 * The limits placed on a session key issued by the account.
 *
 * @typedef {Object} SessionKeyPolicy
 * @property {string} contractAddress - The only contract the session key may call.
 * @property {string[]} selectors - The entrypoints the session key is allowed to invoke.
 * @property {number} expiresAt - The unix timestamp, in seconds, after which the key is rejected.
 * @property {TypedData} [authorization] - The typed data the owner signed to grant the session.
 */

/**
 * A batch of user operations that the paymaster may submit in one transaction.
 *
 * @typedef {Object} UserOperationBatch
 * @property {SponsoredUseroperation[]} operations - The individual operations, in execution order.
 * @property {boolean} atomic - Whether a failure of one operation reverts the whole batch.
 */

/**
 * Selects which contract events a starknet_getEvents scan returns.
 *
 * @typedef {Object} OnChainEventFilter
 * @property {string} contractAddress - The contract emitting the events.
 * @property {string[]} keys - The event keys to match, first one being the selector.
 * @property {number} fromBlock - The first block of the scanned range.
 * @property {number | 'latest'} toBlock - The last block of the scanned range.
 */

export {}
