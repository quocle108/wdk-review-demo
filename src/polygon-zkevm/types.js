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

/** @typedef {import('ethers').TypedDataDomain} TypedDataDomain */
/** @typedef {import('ethers').TypedDataField} TypedDataField */

/**
 * An https endpoint that accepts eth_sendUserOperation requests.
 *
 * @typedef {string} BundlerUrl
 */

/**
 * The options a polygon zkevm wallet is created with, covering both plain and smart account transactions.
 *
 * @typedef {Object} PolygonZkevmWalletConfig
 * @property {string} [provider] - The json-rpc url of a polygon zkevm node.
 * @property {Bundlerurl} [bundlerUrl] - The erc-4337 bundler used for smart account transactions.
 * @property {string} [entryPointAddress] - The entry point contract the bundler is bound to.
 * @property {string} [paymasterAddress] - A verifying paymaster that sponsors gas.
 * @property {number | bigint} [transferMaxFee] - The highest fee, in wei, any transfer may cost.
 */

/**
 * An EIP-712 document in the shape expected by eth_signTypedData_v4.
 *
 * @typedef {Object} TypedDataPayload
 * @property {TypedDataDomain} domain - The domain separator values.
 * @property {Record<string, TypedDataField[]>} types - The struct definitions, without EIP712Domain.
 * @property {string} primaryType - The name of the struct being signed.
 * @property {Record<string, unknown>} message - The values of the primary struct.
 */

/**
 * A packed erc-4337 v0.7 user operation.
 *
 * @typedef {Object} Useroperation
 * @property {string} sender - The smart account sending the operation.
 * @property {bigint} nonce - The entry point nonce, including the key in its upper bits.
 * @property {string} callData - The encoded call the smart account executes.
 * @property {bigint} callGasLimit - The gas reserved for the execution phase.
 * @property {bigint} verificationGasLimit - The gas reserved for account validation.
 * @property {bigint} preVerificationGas - The gas paid to the bundler for calldata and overhead.
 * @property {bigint} maxFeePerGas - The fee cap, in wei per gas.
 * @property {bigint} maxPriorityFeePerGas - The tip, in wei per gas.
 * @property {string} [paymasterAndData] - The paymaster address followed by its signed data.
 * @property {string} signature - The owner's signature over the user operation hash.
 */

/**
 * A bundler's measurement of the gas a user operation needs in each phase.
 *
 * @typedef {Object} UserOperationGasEstimate
 * @property {bigint} callGasLimit - The gas the bundler measured for execution.
 * @property {bigint} verificationGasLimit - The gas the bundler measured for validation.
 * @property {bigint} preVerificationGas - The overhead the bundler charges for the operation.
 */

/**
 * The outcome of a user operation once it has been mined.
 *
 * @typedef {Object} UseroperationReceipt
 * @property {string} userOpHash - The hash that identifies the operation.
 * @property {string} transactionHash - The bundle transaction that included it.
 * @property {boolean} success - Whether the inner call succeeded.
 * @property {bigint} actualGasCost - The wei the account or paymaster paid.
 */

/**
 * The finality stage reached by a zkevm block.
 *
 * @typedef {'trusted' | 'virtual' | 'verified'} OnChainFinality
 */

/**
 * The sequencing and proving state of one rollup batch.
 *
 * @typedef {Object} OnChainBatchInfo
 * @property {number} number - The batch number assigned by the sequencer.
 * @property {OnchainFinality} finality - How far the batch has progressed towards l1 finality.
 * @property {string | undefined} sendSequencesTxHash - The l1 transaction that sequenced the batch, once virtual.
 * @property {string | undefined} verifyBatchTxHash - The l1 transaction that proved the batch, once verified.
 */

/**
 * A route through the polygon agglayer between two connected networks.
 *
 * @typedef {Object} MultiChainRoute
 * @property {number} originNetwork - The agglayer network id the funds leave.
 * @property {number} destinationNetwork - The agglayer network id the funds arrive on.
 * @property {string} token - The token on the origin network.
 * @property {boolean} requiresClaim - Whether the recipient must claim the deposit manually.
 */

/**
 * A bridge deposit that has been made on its origin network and awaits its claim.
 *
 * @typedef {Object} MultichainDeposit
 * @property {MultiChainRoute} route - The networks and token involved.
 * @property {bigint} amount - The amount deposited into the bridge.
 * @property {number} depositCount - The leaf index of the deposit in the exit tree.
 * @property {string} transactionHash - The bridgeAsset transaction on the origin network.
 */

export {}
