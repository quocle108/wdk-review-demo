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

import { AbiCoder, concat, keccak256, toBeHex, zeroPadValue } from 'ethers'

/** @typedef {import('../types.js').UserOperation} UserOperation */
/** @typedef {import('../types.js').UserOperationGasEstimate} UserOperationGasEstimate */

/**
 * A user operation flattened into the packed layout of entry point v0.7.
 *
 * @typedef {Object} PackedUseroperation
 * @property {string} sender - The smart account address.
 * @property {bigint} nonce - The full 256-bit nonce.
 * @property {string} accountGasLimits - The verification and call gas limits packed into 32 bytes.
 * @property {string} gasFees - The priority fee and fee cap packed into 32 bytes.
 * @property {string} callData - The execution calldata.
 * @property {string} paymasterAndData - The paymaster section, or 0x.
 */

/**
 * A dummy signature long enough for bundlers to simulate signature verification.
 *
 * @type {string}
 */
export const DUMMY_SIGNATURE = '0x' + 'ff'.repeat(64) + '1c'

/**
 * Packs the gas limits and fees of a user operation into the v0.7 layout.
 *
 * @param {UserOperation} userOp - The operation to pack.
 * @returns {PackedUseroperation} The operation as stored by the entry point.
 */
export function packUserOperation (userOp) {
  return {
    sender: userOp.sender,
    nonce: userOp.nonce,
    accountGasLimits: concat([zeroPadValue(toBeHex(userOp.verificationGasLimit), 16), zeroPadValue(toBeHex(userOp.callGasLimit), 16)]),
    gasFees: concat([zeroPadValue(toBeHex(userOp.maxPriorityFeePerGas), 16), zeroPadValue(toBeHex(userOp.maxFeePerGas), 16)]),
    callData: userOp.callData,
    paymasterAndData: userOp.paymasterAndData ?? '0x'
  }
}

/**
 * Computes the hash the smart account owner signs for a user operation.
 *
 * @param {UserOperation} userOp - The operation to hash.
 * @param {string} entryPoint - The entry point address mixed into the hash.
 * @param {number} [chainId] - The chain id mixed into the hash, polygon zkevm mainnet by default (default: 1101).
 * @returns {string} The 32-byte user operation hash.
 */
export function hashUserOperation (userOp, entryPoint, chainId = 1101) {
  const packed = packUserOperation(userOp)
  const coder = AbiCoder.defaultAbiCoder()

  const inner = keccak256(coder.encode(
    ['address', 'uint256', 'bytes32', 'bytes32', 'bytes32', 'uint256', 'bytes32', 'bytes32'],
    [packed.sender, packed.nonce, keccak256('0x'), keccak256(packed.callData), packed.accountGasLimits, userOp.preVerificationGas, packed.gasFees, keccak256(packed.paymasterAndData)]
  ))

  return keccak256(coder.encode(['bytes32', 'address', 'uint256'], [inner, entryPoint, chainId]))
}

/**
 * Computes the most wei a user operation can cost under its current limits.
 *
 * @param {UserOperation} userOp - The operation whose limits and fee cap are used.
 * @param {bigint | undefined} paymasterOverhead - The extra gas consumed by a paymaster's postOp (default: 0n).
 * @returns {bigint} The maximum prefund the entry point will require.
 */
export function maxUserOperationCost (userOp, paymasterOverhead = 0n) {
  const gas = userOp.callGasLimit + userOp.verificationGasLimit + userOp.preVerificationGas + paymasterOverhead
  return gas * userOp.maxFeePerGas
}

/**
 * Applies a gas estimate to an operation, keeping any limit that is already larger.
 *
 * @param {UserOperation} userOp - The operation to update.
 * @param {UserOperationGasEstimate} estimate - The limits suggested by the bundler.
 * @param {boolean} [preferEstimate] - Always take the estimate, even when it lowers a limit (default: false).
 * @returns {UserOperation} A new operation with the merged gas limits.
 */
export function applyGasEstimate (userOp, estimate, preferEstimate = false) {
  const pick = (current, next) => preferEstimate || next > current ? next : current

  return {
    ...userOp,
    callGasLimit: pick(userOp.callGasLimit, estimate.callGasLimit),
    verificationGasLimit: pick(userOp.verificationGasLimit, estimate.verificationGasLimit),
    preVerificationGas: pick(userOp.preVerificationGas, estimate.preVerificationGas)
  }
}

/**
 * Splits a 256-bit entry point nonce into its key and sequence parts.
 *
 * @param {bigint} nonce - The full nonce.
 * @returns {Array<bigint>} A two-element list holding the 192-bit key and the 64-bit sequence.
 */
export function splitNonce (nonce) {
  return [nonce >> 64n, nonce & ((1n << 64n) - 1n)]
}
