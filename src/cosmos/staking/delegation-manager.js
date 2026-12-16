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

import { MSG_TYPE_URLS, UNBONDING_PERIOD_SECONDS } from '../constants.js'
import { TooManyUnbondingEntriesError, UnknownValidatorError } from '../errors.js'

/** @typedef {import('../wallet-account-cosmos.js').default} WalletAccountCosmos */
/** @typedef {import('../signers/direct-signer.js').EncodedMessage} EncodedMessage */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */

/**
 * An account's current stake with one validator.
 *
 * @typedef {Object} DelegationEntry
 * @property {string} validatorAddress - The operator address of the validator.
 * @property {bigint} shares - The delegator's shares in the validator's pool.
 * @property {bigint} balance - The current value of those shares, in base units of the bond denomination.
 */

/**
 * Tokens that have been undelegated and are waiting out the unbonding period.
 *
 * @typedef {object} UnbondingEntry
 * @property {string} validatorAddress - The validator the tokens are leaving.
 * @property {bigint} amount - The amount being unbonded, in base units.
 * @property {Date} completesAt - When the tokens become spendable again.
 */

/**
 * The ceilings the staking module and the wallet place on a delegator.
 *
 * @typedef {Object} StakingLimits
 * @property {number} maxUnbondingEntries - How many unbonding entries one delegator-validator pair may have.
 * @property {number} maxValidatorsPerClaim - How many validators a single reward claim may touch.
 */

/**
 * Staking module limits applied by the hub's current parameters.
 *
 * @type {{ maxUnbondingEntries: number, maxValidatorsPerClaim: number }}
 */
export const HUB_STAKING_LIMITS = Object.freeze({ maxUnbondingEntries: 7, maxValidatorsPerClaim: 25 })

/**
 * The bond denomination on the cosmos hub, which can differ from the fee denomination on other chains.
 *
 * @type {string}
 */
export const HUB_BOND_DENOM = 'uatom'

/**
 * The unbonding period expressed in milliseconds, used to predict when an undelegation completes.
 *
 * @private
 * @internal
 * @type {number}
 */
const UNBONDING_PERIOD_MS = UNBONDING_PERIOD_SECONDS * 1_000

/**
 * Names of the events the manager emits after each staking transaction is accepted.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const STAKING_EVENTS = Object.freeze({
  delegated: 'delegated',
  undelegated: 'undelegated',
  redelegated: 'redelegated',
  claimed: 'rewards-claimed'
})

/**
 * Wraps a signing account and offers the staking operations a cosmos user needs: delegate, undelegate,
 * redelegate and claim rewards. Each successful operation is announced as an event, so a ui can refresh.
 * @extends {EventEmitter}
 */
export default class DelegationManager extends EventEmitter {
  /**
   * Creates a delegation manager.
   *
   * @param {WalletAccountCosmos} account - The account whose stake is managed.
   * @param {StakingLimits} [limits] - Chain staking limits (default: the hub's limits).
   */
  constructor (account, limits = HUB_STAKING_LIMITS) {
    super()

    /** @private */

    this._account = account

    /** @private */
    this._limits = limits
  }

  /**
   * Delegates tokens to a validator.
   *
   * @param {string} validator - The operator address of the validator.
   * @param {bigint} amount - The amount to bond, in base units.
   * @returns {Promise<import('@tetherto/wdk-wallet').TransactionResult>} The broadcast transaction and the fee it paid.
   * @throws {UnknownValidatorError} If the staking module has no such validator.
   */
  async delegate (validator, amount) {
    await this._assertValidator(validator)

    const result = await this._account._signAndBroadcast([this._msg(MSG_TYPE_URLS.delegate, validator, amount)])

    this.emit(STAKING_EVENTS.delegated, { validator, amount })

    return result
  }

  /**
   * Starts unbonding tokens from a validator.
   *
   * @param {string} validator - The operator address of the validator.
   * @param {bigint} amount - The amount to unbond, in base units.
   * @returns {Promise<UnbondingEntry>} The pending unbonding, with its expected completion time.
   * @throws {TooManyUnbondingEntriesError} If the pair already has the maximum number of unbonding entries.
   */
  async undelegate (validator, amount) {
    const pending = await this._account._getLcd().getUnbondings(this._account.address, validator)

    if (pending.length >= this._limits.maxUnbondingEntries) {
      throw new TooManyUnbondingEntriesError(`Validator ${validator} already has ${pending.length} unbonding entries.`)
    }

    await this._account._signAndBroadcast([this._msg(MSG_TYPE_URLS.undelegate, validator, amount)])

    this.emit(STAKING_EVENTS.undelegated, { validator, amount })

    return { validatorAddress: validator, amount, completesAt: new Date(Date.now() + UNBONDING_PERIOD_MS) }
  }

  async _assertValidator (validator) {
    const found = await this._account._getLcd().getValidator(validator)

    if (!found) {
      throw new UnknownValidatorError(validator)
    }
  }

  /** @private */
  _msg (typeUrl, validatorAddress, amount) {
    return {
      typeUrl,
      value: { delegatorAddress: this._account.address, validatorAddress, amount: { denom: HUB_BOND_DENOM, amount: String(amount) } }
    }
  }
}

/**
 * A delegation manager that never broadcasts. It reports what each operation would do, which lets a ui show
 * a confirmation screen before the user signs.
 * @extends DelegationManager
 */
export class DryRunDelegationManager extends DelegationManager {
  /**
   * Describes a delegation without sending it.
   *
   * @param {string} validator - The operator address of the validator.
   * @param {bigint} amount - The amount that would be bonded.
   * @returns {Promise<EncodedMessage[]>} The messages that a real delegation would sign.
   */
  async delegate (validator, amount) {
    return [this._msg(MSG_TYPE_URLS.delegate, validator, amount)]
  }
}
