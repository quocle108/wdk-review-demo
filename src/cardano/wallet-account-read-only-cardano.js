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

import BlockfrostClient from './providers/blockfrost-client.js'
import ProtocolParametersCache from './utils/protocol-parameters.js'
import { AddressNotFoundError } from './errors.js'

/** @typedef {import('./providers/blockfrost-client.js').BlockfrostConfig} BlockfrostConfig */
/** @typedef {import('./utils/utxo-selector.js').Utxo} Utxo */
/** @typedef {import('@tetherto/wdk-wallet').TransferOptions} TransferOptions */

/**
 * The lovelace and native-asset totals held by an address.
 *
 * @typedef {object} CardanoBalance
 * @property {bigint} lovelace - The ada balance, in lovelace.
 * @property {Map<string, bigint>} assets - The native-asset amounts keyed by `policyId + assetNameHex`.
 */

/**
 * The delegation status of the stake key behind an address.
 *
 * @typedef {Object} StakeKeyStatus
 * @property {string} stakeAddress - The bech32 reward address.
 * @property {boolean} registered - Whether the stake key registration certificate is on chain.
 * @property {string | undefined} poolId - The bech32 id of the pool the key delegates to, if any.
 * @property {bigint} withdrawableRewards - The rewards, in lovelace, that can be withdrawn now.
 */

/**
 * @typedef {Object} CardanoTip
 * @property {number} slot - The absolute slot of the newest block.
 * @property {number} epoch - The epoch the newest block belongs to.
 * @property {string} hash - The hash of the newest block.
 */

/**
 * The settings needed to watch a cardano address without holding its keys.
 *
 * @typedef {Object} CardanoReadOnlyConfig
 * @property {BlockfrostConfig} provider - The blockfrost project settings.
 * @property {'mainnet' | 'preprod' | 'preview'} [network] - The cardano network the address belongs to (default: 'mainnet').
 */

export default class WalletAccountReadOnlyCardano extends WalletAccountReadOnly {
  /**
   * Creates a read-only cardano account for a payment address.
   *
   * @param {string} address - The bech32 base or enterprise address to inspect.
   * @param {CardanoReadOnlyConfig} config - The only's config.
   */
  constructor (address, config) {
    super(address, config)

    /**
     * The provider and network settings.
     *
     * @protected
     * @type {CardanoReadOnlyConfig}
     */
    this._config = config

    /**
     * The blockfrost client, created the first time the chain is queried.
     *
     * @protected
     */
    this._provider = undefined

    /**
     * The protocol parameters cache shared by balance and fee code.
     *
     * @protected
     * @type {ProtocolParametersCache | undefined}
     */
    this._parameters = undefined

    /**
     * The unspent outputs found by the last utxo scan.
     *
     * @protected
     * @type {import('./utils/utxo-selector.js').Utxo[] | undefined}
     */
    this._utxos = undefined

    /**
     * The balance computed from the last utxo scan.
     *
     * @protected
     * @type {CardanoBalance | undefined}
     */
    this._balance = undefined

    /**
     * The stake key status of the address, read on demand.
     *
     * @protected
     * @type {{ stakeAddress: string, registered: boolean, poolId: string | undefined, withdrawableRewards: bigint } | undefined}
     */
    this._stakeStatus = undefined

    /**
     * The chain tip at the time of the last utxo scan.
     *
     * @protected
     * @type {CardanoTip | undefined}
     */
    this._scanTip = undefined
  }

  /**
   * Returns the ada balance of the address. See [RPC spec](https://ethereum.org/en/developers/docs/apis/json-rpc/).
   *
   * @returns {Promise<bigint>} The lovelace held across every unspent output.
   */
  async getBalance () {
    const balance = await this._scan()

    return balance.lovelace
  }

  /**
   * Returns the balance of one native asset.
   *
   * @param {string} tokenAddress - The asset unit, i.e. the policy id followed by the hex asset name.
   * @returns {Promise<bigint>} The quantity of the asset held by the address.
   */
  async getTokenBalance (tokenAddress) {
    const balance = await this._scan()

    return balance.assets.get(tokenAddress) ?? 0n
  }

  /**
   * Returns the delegation status of the stake key of the address.
   *
   * @returns {Promise<{ stakeAddress: string, registered: boolean, poolId: string | undefined, withdrawableRewards: bigint }>} The registration, pool and reward state of the stake key.
   * @throws {AddressNotFoundError} If the provider has never seen the address.
   */
  async getStakeStatus () {
    if (!this._stakeStatus) {
      const address = await this.getAddress()
      const info = await this._getProvider().get(`/addresses/${address}`)

      if (!info) {
        throw new AddressNotFoundError(address)
      }

      const account = await this._getProvider().get(`/accounts/${info.stake_address}`)

      this._stakeStatus = {
        stakeAddress: info.stake_address,
        registered: account.active,
        poolId: account.pool_id ?? undefined,
        withdrawableRewards: BigInt(account.withdrawable_amount)
      }
    }

    return this._stakeStatus
  }

  /**
   * Returns the blockfrost client, creating it on first use.
   *
   * @protected
   * @returns {BlockfrostClient} The client bound to the configured project.
   */
  _getProvider () {
    this._provider ??= new BlockfrostClient(this._config.provider)

    return this._provider
  }

  /**
   * Returns the shared protocol parameters cache.
   *
   * @protected
   * @returns {Object} The cache that serves the current epoch parameters.
   */
  _getParameters () {
    this._parameters ??= new ProtocolParametersCache(this._getProvider())

    return this._parameters
  }

  /**
   * Loads every unspent output of the address and totals them.
   *
   * @protected
   * @returns {Promise<CardanoBalance>} The lovelace and asset totals of the scan.
   */
  async _scan () {
    const address = await this.getAddress()
    const tip = await this._getProvider().get('/blocks/latest')

    if (this._balance && this._scanTip?.hash === tip.hash) {
      return this._balance
    }

    this._utxos = await this._getProvider().getAll(`/addresses/${address}/utxos`)
    this._scanTip = { slot: tip.slot, epoch: tip.epoch, hash: tip.hash }

    const assets = new Map()
    let lovelace = 0n

    for (const utxo of this._utxos) {
      for (const { unit, quantity } of utxo.amount) {
        if (unit === 'lovelace') {
          lovelace += BigInt(quantity)
        } else {
          assets.set(unit, (assets.get(unit) ?? 0n) + BigInt(quantity))
        }
      }
    }

    this._balance = { lovelace, assets }

    return this._balance
  }
}
