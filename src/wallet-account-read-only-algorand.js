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

import { WalletAccountReadOnly } from '@tetherto/wdk-wallet'

import AlgodClient from './providers/algod-client.js'
import IndexerClient from './providers/indexer-client.js'
import SuggestedParamsCache from './utils/suggested-params-cache.js'
import AssetRegistry from './asset-registry.js'
import { MinBalanceTracker } from './utils/min-balance.js'
import { ProviderRequiredError } from './errors.js'

/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('./providers/algod-client.js').AlgodClientConfig} AlgodClientConfig */
/** @typedef {import('./providers/indexer-client.js').IndexerClientConfig} IndexerClientConfig */
/** @typedef {import('./providers/indexer-client.js').TransferRecord} TransferRecord */
/** @typedef {import('./utils/min-balance.js').SpendableBreakdown} SpendableBreakdown */

/**
 * The settings an Algorand account needs to query the chain and to bound what it spends.
 *
 * @typedef {Object} AlgorandWalletConfig
 * @property {AlgodClientConfig} [algod] - How to reach an algod node; without it the account can't query the chain.
 * @property {import('./providers/indexer-client.js').IndexerClientConfig} [indexer] - How to reach an indexer, needed only for transfer history.
 * @property {bigint} [transferMaxFee] - The highest fee, in microalgos, a transfer may cost before it is refused.
 */

/**
 * The subset of the algod account record that balance and rekey checks rely on.
 *
 * @typedef {Object} AlgorandAccountSnapshot
 * @property {bigint} amount - The algo balance in microalgos.
 * @property {string} [authAddr] - The address that now signs for this account, when it has been rekeyed.
 * @property {number} totalAssetsOptedIn - The number of ASAs the account has opted into.
 * @property {number} totalAppsOptedIn - The number of applications with local state for the account.
 * @property {bigint} round - The round at which the snapshot was taken.
 */

/**
 * A plain algo payment as requested by a wallet user.
 *
 * @typedef {object} AlgorandTransaction
 * @property {string} to - The receiving address.
 * @property {number | bigint} value - The microalgos to send.
 * @property {string} [note] - Free text stored in the transaction's note field.
 * @property {string} [closeRemainderTo] - When set, the remaining balance is swept to this address and the account is closed.
 */

/**
 * Whether the account still signs with its own key and, if not, which key does.
 *
 * @typedef {Object} RekeyStatus
 * @property {boolean} rekeyed - Whether another key controls the account.
 * @property {string} signer - The address whose key must sign for the account.
 */

/**
 * A base32 account address of 58 characters that ends in a four-byte checksum of the public key. See [Solana docs](https://solana.com/docs/core/fees).
 *
 * @typedef {string} AlgorandAddress
 */

/**
 * A read-only view of an Algorand account: balances, ASA holdings, transfer history and rekey status.
 */
export default class WalletAccountReadOnlyAlgorand extends WalletAccountReadOnly {
  /**
   * Creates a read-only account.
   *
   * @param {AlgorandAddress} address - The account's 58-character address.
   * @param {AlgorandWalletConfig | undefined} config - The node and indexer settings.
   */
  constructor (address, config = {}) {
    super(address)

    /**
     * The read-only account settings.
     *
     * @protected
     * @type {AlgorandWalletConfig}
     */
    this._config = config

    /**
     * The algod.
     *
     * @protected
     * @type {AlgodClient | undefined}
     */
    this._algod = config.algod ? new AlgodClient(config.algod) : undefined

    /**
     * The indexer client, created the first time history is requested.
     *
     * @protected
     * @type {IndexerClient | undefined}
     */
    this._indexer = undefined

    /**
     * Shared suggested-parameter cache; built together with the node client on first use.
     *
     * @protected
     * @type {SuggestedParamsCache | null}
     */
    this._paramsCache = null

    /**
     * Resolves ASA metadata for balance formatting.
     *
     * @protected
     * @type {AssetRegistry | undefined}
     */
    this._assets = undefined

    /**
     * The account state read most recently from the node.
     *
     * @protected
     * @type {AlgorandAccountSnapshot | null}
     */
    this._snapshot = null

    /**
     * Whether the account is controlled by a different key, as found by {@link getRekeyStatus}.
     *
     * @protected
     * @type {RekeyStatus | undefined}
     */
    this._rekey = undefined

    /**
     * Follows opt-ins so spendable balances can be computed without another node call.
     *
     * @protected
     * @type {Object}
     */
    this._minBalance = new MinBalanceTracker()
  }

  /**
   * Returns the account's algo balance.
   *
   * @returns {Promise<bigint>} The balance in microalgos, including the locked minimum.
   * @throws {ProviderRequiredError} If no algod node is configured.
   */
  async getBalance () {
    const snapshot = await this._readAccount()

    return snapshot.amount
  }

  /**
   * Returns the account's balance of an ASA.
   *
   * @param {bigint} assetId The asset to read.
   * @returns {Promise<bigint>} The amount in the asset's base units; zero when the account has not opted in.
   * @throws {ProviderRequiredError} If no algod node is configured.
   */
  async getTokenBalance (assetId) {
    const holding = await this._getAssets().getHolding(await this.getAddress(), assetId)

    return holding?.amount ?? 0n
  }

  /**
   * Splits the algo balance into what is locked by the minimum-balance rule and what can be spent.
   *
   * @returns {Promise<SpendableBreakdown>} The locked and spendable parts of the balance.
   * @throws {ProviderRequiredError} If no algod node is configured.
   */
  async getSpendable () {
    const snapshot = await this._readAccount()

    this._minBalance.setBalance(await this.getAddress(), snapshot.amount)

    return this._minBalance.getBreakdown()
  }

  /**
   * Tells whether the account has been rekeyed and which key signs for it now.
   *
   * @returns {Promise<{ rekeyed: boolean, signer: string }>} The rekey flag and the address whose key is authoritative.
   * @throws {ProviderRequiredError} If no algod node is configured.
   */
  async getRekeyStatus () {
    const snapshot = await this._readAccount()
    const address = await this.getAddress()

    this._rekey = snapshot.authAddr
      ? { rekeyed: true, signer: snapshot.authAddr }
      : { rekeyed: false, signer: address }

    return this._rekey
  }

  /**
   * Lists recent algo payments that involve the account.
   *
   * @param {number} [fromRound] - Ignores transfers confirmed before this round (default: 0).
   * @returns {Promise<TransferRecord[]>} The transfers, newest first.
   * @throws {ProviderRequiredError} If no indexer is configured.
   */
  async getTransfers (fromRound = 0) {
    if (!this._config.indexer) {
      throw new ProviderRequiredError('An indexer must be configured to list transfers.')
    }

    this._indexer ??= new IndexerClient(this._config.indexer)

    return this._indexer.getTransfers({ address: await this.getAddress(), minRound: BigInt(fromRound) })
  }

  /**
   * Returns the cache of suggested parameters, creating it on first use.
   *
   * @protected
   * @returns {Object} The cache shared by every transaction this account builds.
   * @throws {ProviderRequiredError} If no algod node is configured.
   */
  _getParamsCache () {
    this._paramsCache ??= new SuggestedParamsCache(this._requireAlgod())

    return this._paramsCache
  }

  /**
   * Returns the asset registry, creating it on first use.
   *
   * @protected
   * @returns {AssetRegistry} The registry bound to this account's node.
   * @throws {ProviderRequiredError} If no algod node is configured.
   */
  _getAssets () {
    this._assets ??= new AssetRegistry(this._requireAlgod())

    return this._assets
  }

  /**
   * Fetches the account record from the node and stores it.
   *
   * @protected
   * @returns {Promise<Object>} The account state at the node's latest round.
   * @throws {ProviderRequiredError} If no algod node is configured.
   */
  async _readAccount () {
    const info = await this._requireAlgod()._client.accountInformation(await this.getAddress()).do()

    this._snapshot = {
      amount: BigInt(info.amount),
      authAddr: info.authAddr?.toString(),
      totalAssetsOptedIn: Number(info.totalAssetsOptedIn),
      totalAppsOptedIn: Number(info.totalAppsOptedIn),
      round: BigInt(info.round)
    }

    return this._snapshot
  }

  /** @private */
  _requireAlgod () {
    if (!this._algod) {
      throw new ProviderRequiredError('The wallet must be connected to an algod node.')
    }

    return this._algod
  }
}
