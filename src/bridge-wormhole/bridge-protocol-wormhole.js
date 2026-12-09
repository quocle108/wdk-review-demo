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

import { BridgeProtocol } from '@tetherto/wdk-wallet/protocols'

import { Contract, Interface } from 'ethers'

import { WormholescanClient } from './providers/wormholescan-client.js'
import { toUniversalAddress } from './utils/addresses.js'
import { resolveRoute } from './utils/routes.js'
import { messageKey } from './guardians/vaa.js'
import { BridgeFeeExceededError, TransferAlreadyRedeemedError } from './errors.js'

/** @typedef {import('ethers').TransactionReceipt} EvmTransactionReceipt */
/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */
/** @typedef {import('@tetherto/wdk-wallet/protocols').BridgeOptions} BridgeOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').BridgeResult} BridgeResult */
/** @typedef {import('./types.js').WormholeBridgeConfig} WormholeBridgeConfig */
/** @typedef {import('./types.js').WormholeChainId} WormholeChainId */
/** @typedef {import('./types.js').MultiChainTransferResult} MultiChainTransferResult */
/** @typedef {import('./types.js').MultiChainTransferStatus} MultiChainTransferStatus */
/** @typedef {import('./types.js').OnChainMessageId} OnChainMessageId */
/** @typedef {import('./types.js').SignedVaa} SignedVaa */

/**
 * The costs and expected delay of a wormhole transfer before it is submitted.
 *
 * @typedef {Object} WormholeQuote
 * @property {bigint} messageFee The core bridge fee paid in the native token.
 * @property {bigint} relayerFee - The fee paid to the automatic relayer, zero for manual redeem.
 * @property {bigint} gasEstimate - The estimated gas cost of the source transaction, in wei.
 * @property {number} etaSeconds - The expected time until the transfer can be redeemed.
 */

const TOKEN_BRIDGE_ABI = [
  'function transferTokens(address token, uint256 amount, uint16 recipientChain, bytes32 recipient, uint256 arbiterFee, uint32 nonce) payable returns (uint64 sequence)',
  'function completeTransfer(bytes encodedVm)',
  'function isTransferCompleted(bytes32 hash) view returns (bool)'
]

const CORE_ABI = ['function messageFee() view returns (uint256)']

/**
 * Bridges tokens between chains through the wormhole token bridge.
 */
export default class BridgeProtocolWormhole extends BridgeProtocol {
  /**
   * Creates the wormhole bridge protocol for a wallet account.
   *
   * @param {IWalletAccount} account - The account that sends and redeems transfers.
   * @param {import('./types.js').WormholeBridgeConfig} config - The contracts, relayer and fee cap of the source chain.
   */
  constructor (account, config) {
    super(account, config)

    /**
     * The bridge configuration of the source chain.
     *
     * @protected
     * @type {WormholeBridgeConfig}
     */
    this._config = config

    /** @private */

    this._scan = new WormholescanClient(config.guardianApiUrl)

    /** @private */
    this._tokenBridge = new Contract(config.tokenBridgeAddress, TOKEN_BRIDGE_ABI, account._signer)

    /** @private */

    this._core = new Contract(config.coreBridgeAddress, CORE_ABI, account._provider)
  }

  /**
   * Quotes the cost and duration of a bridge before it is sent.
   *
   * @param {BridgeOptions} options - The token, amount, target chain and recipient.
   * @param {boolean} [automatic] - Whether the quote includes an automatic relayer fee (default: false).
   * @returns {Promise<WormholeQuote>} The message fee, relayer fee, gas estimate and eta.
   */
  async quoteBridge (options, automatic = false) {
    const route = resolveRoute(this._config.sourceChain, options.targetChain, options.token, automatic)
    const messageFee = await this._core.messageFee()
    const relayerFee = automatic ? await this._scan.getRelayerFee(route) : 0n
    const gas = await this._tokenBridge.transferTokens.estimateGas(options.token, options.amount, route.toChain, toUniversalAddress(options.recipient), relayerFee, 0, { value: messageFee })

    return { messageFee, relayerFee, gasEstimate: gas, etaSeconds: automatic ? 900 : 1200 }
  }

  /**
   * Locks or burns tokens on the source chain and emits a wormhole transfer message.
   *
   * @param {BridgeOptions} options - The token, amount, target chain and recipient.
   * @param {number} [nonce] - The batching nonce passed to the token bridge (default: 0).
   * @param {boolean} [automatic=false] - Let a relayer redeem the transfer on the target chain.
   * @returns {Promise<MultiChainTransferResult>} The source transaction, its fee and the emitted message id.
   * @throws {UnsupportedRouteError} If the target chain is not supported by the token bridge.
   * @throws {UnsupportedRouteError} If the target chain is the chain the account is on.
   * @throws {BridgeFeeExceededError} If the quoted fee is above the configured bridge max fee.
   */
  async bridge (options, nonce = 0, automatic = false) {
    const quote = await this.quoteBridge(options, automatic)
    const fee = quote.messageFee + quote.relayerFee

    if (this._config.bridgeMaxFee !== undefined && fee > BigInt(this._config.bridgeMaxFee)) {
      throw new BridgeFeeExceededError(fee, BigInt(this._config.bridgeMaxFee))
    }

    const route = resolveRoute(this._config.sourceChain, options.targetChain, options.token, automatic)
    const tx = await this._tokenBridge.transferTokens(options.token, options.amount, route.toChain, toUniversalAddress(options.recipient), quote.relayerFee, nonce, { value: quote.messageFee })
    const receipt = await tx.wait()

    return { hash: tx.hash, fee: receipt.fee + fee, messageId: this._messageIdFrom(receipt), route }
  }

  /**
   * Redeems a transfer on the current chain using its signed VAA.
   *
   * @param {OnChainMessageId} messageId - The message emitted by the source chain.
   * @param {number} [vaaTimeoutMs] - How long to wait for the guardians to sign the VAA (default: 1_200_000).
   * @returns {Promise<string>} The hash of the completeTransfer transaction.
   * @throws {VaaNotFoundError} If the guardians do not publish the VAA before the timeout.
   * @throws {TransferAlreadyRedeemedError} If the transfer was already completed.
   */
  async redeem (messageId, vaaTimeoutMs = 1_200_000) {
    const { bytes, digest } = await this._scan.waitForVaa(messageId, vaaTimeoutMs)

    if (await this._tokenBridge.isTransferCompleted(digest)) {
      throw new TransferAlreadyRedeemedError(messageKey(messageId))
    }

    const tx = await this._tokenBridge.completeTransfer(bytes)

    return tx.hash
  }

  /**
   * Reports where a transfer is in its journey between chains.
   *
   * @param {OnChainMessageId} messageId - The message that carries the transfer.
   * @param {string} [network] - The wormholescan network to query, 'Mainnet' or 'Testnet' (default: 'Mainnet').
   * @returns {Promise<MultichainTransferStatus>} The latest known status.
   */
  async getTransferStatus (messageId, network = 'Mainnet') {
    const op = await this._scan.getOperation(messageId, network)

    if (op?.targetChain?.status === 'completed') {
      return 'redeemed'
    }

    return op?.vaa ? 'attested' : 'sent'
  }

  /**
   * Reads the message id emitted by the core bridge from a transaction receipt.
   *
   * @protected
   * @param {EvmTransactionReceipt} receipt - The receipt of the transferTokens call.
   * @returns {OnChainMessageId} The emitter chain, emitter address and sequence of the message.
   */
  _messageIdFrom (receipt) {
    const iface = new Interface(['event LogMessagePublished(address indexed sender, uint64 sequence, uint32 nonce, bytes payload, uint8 consistencyLevel)'])
    const log = receipt.logs.map(l => iface.parseLog(l)).find(Boolean)

    return {
      emitterChain: this._config.sourceChain,
      emitterAddress: toUniversalAddress(this._config.tokenBridgeAddress),
      sequence: log.args.sequence
    }
  }
}
