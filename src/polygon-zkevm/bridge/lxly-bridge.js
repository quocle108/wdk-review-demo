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

import { Contract, ZeroAddress } from 'ethers'

import { UnsupportedNetworkError } from '../errors.js'

/** @typedef {import('ethers').Signer} Signer */
/** @typedef {import('../types.js').MultiChainRoute} MultiChainRoute */
/** @typedef {import('../types.js').MultiChainDeposit} MultiChainDeposit */
/** @typedef {import('../types.js').OnChainBatchInfo} OnChainBatchInfo */

/**
 * The merkle proof a claim needs, as served by the bridge service.
 *
 * @typedef {Object} MultiChainClaimProof
 * @property {string[]} smtProofLocalExitRoot - The proof of the deposit in the origin's exit tree.
 * @property {string[]} smtProofRollupExitRoot - The proof of the origin's exit root in the rollup tree.
 * @property {string} mainnetExitRoot - The mainnet exit root at proof time.
 * @property {string} rollupExitRoot - The rollup exit root at proof time.
 */

/**
 * Where the bridge contract and its proof service live, and which agglayer network the signer is on.
 *
 * @typedef {object} LxlyBridgeOptions
 * @property {string} bridgeAddress - The unified bridge contract, identical on every connected network.
 * @property {string} bridgeServiceUrl - The base url of the proof service.
 * @property {number} localNetworkId - The agglayer network id of the network the signer is on.
 */

const BRIDGE_ABI = [
  'function bridgeAsset(uint32 destinationNetwork, address destinationAddress, uint256 amount, address token, bool forceUpdateGlobalExitRoot, bytes permitData) payable',
  'function claimAsset(bytes32[32] smtProofLocalExitRoot, bytes32[32] smtProofRollupExitRoot, uint256 globalIndex, bytes32 mainnetExitRoot, bytes32 rollupExitRoot, uint32 originNetwork, address originTokenAddress, uint32 destinationNetwork, address destinationAddress, uint256 amount, bytes metadata)',
  'function depositCount() view returns (uint256)'
]

/**
 * Moves assets between polygon zkevm and the other networks of the agglayer through the unified bridge.
 */
export class LxlyBridge {
  /**
   * Creates a bridge helper for the network the signer is connected to.
   *
   * @param {import('ethers').Signer} signer - The signer that sends bridge and claim transactions.
   * @param {LxlyBridgeOptions} options - The bridge contract, proof service and local network id.
   */
  constructor (signer, options) {
    /** @private */
    this._signer = signer

    /** @private */

    this._contract = new Contract(options.bridgeAddress, BRIDGE_ABI, signer)

    /**
     * The settings of this bridge helper.
     *
     * @protected
     * @type {LxlyBridgeOptions}
     */
    this._options = options
  }

  /**
   * Describes the route from the local network to another network for a token.
   *
   * @param {number} destinationNetwork - The agglayer id of the target network.
   * @param {string} [token] - The token to bridge; the zero address means native ETH (default: '0x0000000000000000000000000000000000000000').
   * @returns {MultichainRoute} The route, including whether the deposit must be claimed by hand.
   * @throws {RangeError} If the destination network id is not a non-negative integer.
   * @throws {UnsupportedNetworkError} If the destination is the local network itself.
   */
  route (destinationNetwork, token = ZeroAddress) {
    if (!Number.isInteger(destinationNetwork) || destinationNetwork < 0) {
      throw new RangeError(`Invalid agglayer network id: ${destinationNetwork}.`)
    }

    if (destinationNetwork === this._options.localNetworkId) {
      throw new UnsupportedNetworkError(destinationNetwork)
    }

    return {
      originNetwork: this._options.localNetworkId,
      destinationNetwork,
      token,
      requiresClaim: destinationNetwork === 0
    }
  }

  /**
   * Deposits assets into the bridge for a recipient on another network.
   *
   * @param {MultiChainRoute} route - The origin, destination and token.
   * @param {string} recipient - The address credited on the destination network.
   * @param {bigint} amount - The amount to bridge, in base units.
   * @param {boolean} [forceUpdateExitRoot] - Push the new exit root to the global tree immediately (default: true).
   * @returns {Promise<MultiChainDeposit>} The deposit details needed to claim it later.
   */
  async deposit (route, recipient, amount, forceUpdateExitRoot = true) {
    const depositCount = Number(await this._contract.depositCount())
    const value = route.token === ZeroAddress ? amount : 0n

    const tx = await this._contract.bridgeAsset(route.destinationNetwork, recipient, amount, route.token, forceUpdateExitRoot, '0x', { value })

    return { route, amount, depositCount, transactionHash: tx.hash }
  }

  /**
   * Fetches the merkle proof that allows a deposit to be claimed.
   *
   * @param {MultiChainDeposit} deposit - The deposit to prove.
   * @param {number} [attempts] - How many times the proof service is polled before giving up (default: 10).
   * @returns {Promise<MultichainClaimProof | undefined>} The proof, or undefined while the deposit is not yet provable.
   */
  async fetchClaimProof (deposit, attempts = 10) {
    const url = `${this._options.bridgeServiceUrl}/merkle-proof?deposit_cnt=${deposit.depositCount}&net_id=${deposit.route.originNetwork}`

    for (let i = 0; i < attempts; i++) {
      const response = await fetch(url)
      if (response.ok) {
        const { proof } = await response.json()
        return {
          smtProofLocalExitRoot: proof.merkle_proof,
          smtProofRollupExitRoot: proof.rollup_merkle_proof,
          mainnetExitRoot: proof.main_exit_root,
          rollupExitRoot: proof.rollup_exit_root
        }
      }
      await new Promise(resolve => setTimeout(resolve, 15_000))
    }

    return undefined
  }

  /**
   * Claims a deposit on the local network once its proof is available.
   *
   * @param {MultiChainDeposit} deposit - The deposit that arrives on this network.
   * @param {MultiChainClaimProof} proof - The proof returned by the bridge service.
   * @param {string} recipient - The address that was credited by the deposit.
   * @param {string} [metadata] - The abi-encoded token metadata forwarded with the claim (default: '0x').
   * @returns {Promise<string>} The hash of the claim transaction.
   */
  async claim (deposit, proof, recipient, metadata = '0x') {
    const globalIndex = BigInt(deposit.depositCount) | (deposit.route.originNetwork === 0 ? 1n << 64n : BigInt(deposit.route.originNetwork - 1) << 32n)

    const tx = await this._contract.claimAsset(
      proof.smtProofLocalExitRoot,
      proof.smtProofRollupExitRoot,
      globalIndex,
      proof.mainnetExitRoot,
      proof.rollupExitRoot,
      deposit.route.originNetwork,
      deposit.route.token,
      deposit.route.destinationNetwork,
      recipient,
      deposit.amount,
      metadata
    )

    return tx.hash
  }

  /**
   * Tells whether a deposit can be claimed given the batch that carried it.
   *
   * @param {OnchainBatchInfo} batch - The batch that included the deposit transaction.
   * @returns {boolean} True once the batch is verified, so its exit root is on l1.
   */
  isClaimable (batch) {
    return batch.finality === 'verified'
  }
}
