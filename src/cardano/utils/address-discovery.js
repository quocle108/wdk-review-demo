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

/** @typedef {import('../providers/blockfrost-client.js').default} BlockfrostClient */

/**
 * A derived payment address and its place in the derivation tree.
 *
 * @typedef {Object} DerivedAddress
 * @property {string} address - The bech32 base address.
 * @property {0 | 1} role - Zero for external (receive) addresses, one for internal (change) addresses.
 * @property {number} index - The address index under that role.
 */

/**
 * The state of the gap-limit scan for one role.
 *
 * @typedef {Object} ChainScanState
 * @property {number} lastUsedIndex - The highest index that has a transaction, or -1 when none has.
 * @property {number} scannedUpTo - The highest index that has been checked.
 */

/**
 * The result of a full discovery pass.
 *
 * @typedef {Object} DiscoveryReport
 * @property {DerivedAddress[]} used - Every address that has at least one transaction.
 * @property {DerivedAddress} nextReceive - The first unused external address.
 * @property {DerivedAddress} nextChange - The first unused internal address.
 */

/**
 * The gap limits applied while scanning.
 *
 * @typedef {Object} GapLimits
 * @property {number} external - The number of unused receive addresses scanned past the last used one.
 * @property {number} internal - The number of unused change addresses scanned past the last used one.
 */

/**
 * The gap limits recommended by cip-1852.
 *
 * @type {GapLimits}
 */
export const CIP1852_GAP_LIMITS = { external: 20, internal: 6 }

export default class AddressDiscovery {
  /**
   * Creates an address discovery helper for one account.
   *
   * @param {BlockfrostClient} provider - The client used to check address history.
   * @param {(role: 0 | 1, index: number) => string} derive - Builds the base address for a role and index.
   * @param {GapLimits} [gapLimits] - How far past the last used address to scan.
   */
  constructor (provider, derive, gapLimits = CIP1852_GAP_LIMITS) {
    /**
     * The provider used for history checks.
     *
     * @protected
     * @type {BlockfrostClient}
     */
    this._provider = provider

    /**
     * The address builder of the account.
     *
     * @protected
     * @type {(role: 0 | 1, index: number) => string}
     */
    this._derive = derive

    /**
     * The gap limits in use.
     *
     * @protected
     * @type {GapLimits}
     */
    this._gapLimits = gapLimits

    /**
     * The scan progress of the receive chain.
     *
     * @protected
     * @type {ChainScanState | undefined}
     */
    this._externalState = undefined

    /**
     * The scan progress of the change chain.
     *
     * @protected
     * @type {ChainScanState | undefined}
     */
    this._internalState = undefined

    /**
     * The report of the last completed pass.
     *
     * @protected
     * @type {DiscoveryReport | undefined}
     */
    this._report = undefined

    /**
     * The address handed out by the last call to `nextReceiveAddress`.
     *
     * @protected
     * @type {DerivedAddress | undefined}
     */
    this._issuedReceive = undefined

    /**
     * The hash of the block the last pass ran against.
     *
     * @protected
     * @type {string | undefined}
     */
    this._scannedAtBlock = undefined
  }

  /**
   * Scans both chains until the gap limits are reached.
   *
   * @returns {Promise<DiscoveryReport>} The used addresses and the next free receive and change addresses.
   */
  async discover () {
    const tip = await this._provider.get('/blocks/latest')

    if (this._report && this._scannedAtBlock === tip.hash) {
      return this._report
    }

    const used = []

    this._externalState = await this._scanRole(0, this._gapLimits.external, used)
    this._internalState = await this._scanRole(1, this._gapLimits.internal, used)
    this._scannedAtBlock = tip.hash
    this._report = {
      used,
      nextReceive: this._at(0, this._externalState.lastUsedIndex + 1),
      nextChange: this._at(1, this._internalState.lastUsedIndex + 1)
    }

    return this._report
  }

  /**
   * Returns a fresh receive address, skipping the one handed out last time.
   *
   * @returns {Promise<DerivedAddress>} The next unused external address.
   */
  async nextReceiveAddress () {
    const report = await this.discover()
    const index = Math.max(report.nextReceive.index, (this._issuedReceive?.index ?? -1) + 1)

    this._issuedReceive = this._at(0, index)

    return this._issuedReceive
  }

  /** @private */
  _at (role, index) {
    return { address: this._derive(role, index), role, index }
  }

  /** @private */
  async _scanRole (role, gap, used) {
    const state = { lastUsedIndex: -1, scannedUpTo: -1 }

    for (let index = 0; index <= state.lastUsedIndex + gap; index++) {
      const entry = this._at(role, index)
      const total = await this._provider.get(`/addresses/${entry.address}/total`)

      state.scannedUpTo = index

      if (total && total.tx_count > 0) {
        state.lastUsedIndex = index
        used.push(entry)
      }
    }

    return state
  }
}
