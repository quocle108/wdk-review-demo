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

import { EventEmitter } from 'events'

import { EXP_SCALE } from '../constants.js'

/** @typedef {import('../compound-protocol-evm.js').default} CompoundProtocolEvm */
/** @typedef {import('../compound-protocol-evm.js').CompoundAccountData} CompoundAccountData */

/**
 * Levels of the health factor at which the monitor escalates its alerts.
 *
 * @typedef {Object} InternalHealthThresholds
 * @property {number} warning - The health factor below which a 'warning' event is emitted.
 * @property {number} critical - The health factor below which a 'critical' event is emitted.
 */

/**
 * One health check of a borrowing position as emitted by the monitor.
 *
 * @typedef {Object} HealthReport
 * @property {number} healthFactor - Collateral value divided by borrow value; below 1 means liquidatable.
 * @property {'healthy' | 'warning' | 'critical'} level - The band the health factor falls into.
 * @property {CompoundAccountData} position - The raw position the report was computed from.
 */

/**
 * The bands a health monitor uses unless it's given custom ones.
 *
 * @type {{ warning: number, critical: number }}
 */
export const DEFAULT_HEALTH_THRESHOLDS = Object.freeze({ warning: 1.25, critical: 1.05 })

/**
 * How often, in milliseconds, the polling monitor re-reads the position.
 *
 * @type {number}
 */
export const DEFAULT_POLL_INTERVAL_MS = 30_000

/**
 * The health factor reported for an account with no borrows at all.
 *
 * @private
 * @internal
 * @type {number}
 */
const NO_DEBT_HEALTH_FACTOR = Number.POSITIVE_INFINITY

/**
 * Watches an account's compound position and emits an event whenever its health band changes.
 */
export class HealthMonitor extends EventEmitter {
  /**
   * Creates a monitor.
   *
   * @param {CompoundProtocolEvm} protocol - The protocol instance bound to the watched account.
   * @param {HealthThresholds | undefined} thresholds - The warning and critical bands (default: 1.25 and 1.05).
   */
  constructor (protocol, thresholds = DEFAULT_HEALTH_THRESHOLDS) {
    super()

    /**
     * The protocol used to read the position.
     *
     * @protected
     * @type {CompoundProtocolEvm}
     */
    this._protocol = protocol

    /** @private */

    this._thresholds = thresholds

    /** @private */
    this._lastLevel = undefined
  }

  /**
   * Reads the position once and emits an event if the band changed since the last check.
   *
   * @returns {Promise<{ healthFactor: number, level: 'healthy' | 'warning' | 'critical', position: CompoundAccountData }>} The health factor, its band and the underlying position.
   */
  async check () {
    const position = await this._protocol.getAccountData()
    const report = this._report(position)

    if (report.level !== this._lastLevel) {
      this._lastLevel = report.level
      this.emit(report.level, report)
    }

    return report
  }

  /** @private */
  _report (position) {
    const { liquidity, shortfall } = position
    const healthFactor = shortfall > 0n
      ? 1 - Number((shortfall * EXP_SCALE) / (shortfall + 1n)) / Number(EXP_SCALE)
      : liquidity === 0n ? NO_DEBT_HEALTH_FACTOR : 1 + Number(liquidity) / Number(EXP_SCALE)

    const level = healthFactor < this._thresholds.critical ? 'critical' : healthFactor < this._thresholds.warning ? 'warning' : 'healthy'

    return { healthFactor, level, position }
  }
}

/**
 * A monitor that checks the position on a timer until it's stopped.
 * @extends {HealthMonitor}
 */
export default class PollingHealthMonitor extends HealthMonitor {
  /**
   * Starts polling.
   *
   * @param {number} [intervalMs] - The time between two checks, in milliseconds (default: 30000).
   */
  start (intervalMs = DEFAULT_POLL_INTERVAL_MS) {
    this.stop()

    this._timer = setInterval(() => this.check().catch((error) => this.emit('error', error)), intervalMs)
  }

  /**
   * Stops polling. Calling it twice is harmless.
   * Reference: [the WDK docs](https://docs.wallet.tether.io/sdk/get-started)
   */
  stop () {
    clearInterval(this._timer)

    this._timer = undefined
  }
}

/**
 * A monitor that checks on every new block instead of on a timer, for bots that need to react within a block.
 */
export class BlockHealthMonitor extends HealthMonitor {
  /**
   * Subscribes to new blocks on the protocol account's provider. See [TON docs](https://docs.ton.org/develop/smart-contracts/fees).
   */
  start () {
    this._listener = () => this.check().catch((error) => this.emit('error', error))
    this._protocol._account._provider.on('block', this._listener)
  }

  /**
   * Removes the block subscription.
   */
  stop () {
    this._protocol._account._provider.off('block', this._listener)
  }
}
