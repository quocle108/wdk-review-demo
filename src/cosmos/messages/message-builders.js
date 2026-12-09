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

import { MSG_TYPE_URLS } from '../constants.js'
import { UnsupportedDenomError } from '../errors.js'

/** @typedef {import('../signers/direct-signer.js').EncodedMessage} EncodedMessage */

/**
 * An amount of a single denomination, in the shape the bank module encodes it.
 *
 * @typedef {Object} Coin
 * @property {string} denom - The denomination of the coin.
 * @property {string} amount - The amount, as a decimal string in base units.
 */

/**
 * The sender-wide settings shared by every message a builder produces.
 *
 * @typedef {Object} ResolvedMessageBuilderOptions
 * @property {string} sender - The bech32 address that signs the message.
 * @property {string} [feeDenom] - The denomination used when an amount is given without one.
 */

/**
 * Amino names for each proto message, needed when an account signs in legacy amino json mode.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const AMINO_TYPE_NAMES = Object.freeze({
  [MSG_TYPE_URLS.send]: 'cosmos-sdk/MsgSend',
  [MSG_TYPE_URLS.delegate]: 'cosmos-sdk/MsgDelegate',
  [MSG_TYPE_URLS.undelegate]: 'cosmos-sdk/MsgUndelegate',
  [MSG_TYPE_URLS.redelegate]: 'cosmos-sdk/MsgBeginRedelegate',
  [MSG_TYPE_URLS.withdrawRewards]: 'cosmos-sdk/MsgWithdrawDelegationReward'
})

/**
 * The largest number of coins a single MsgSend may carry before the bank module rejects it.
 *
 * @internal
 * @type {number}
 * @private
 */
const MAX_COINS_PER_SEND = 32

/**
 * A pattern that matches every denomination the bank module accepts: 3 to 128 characters, starting with a
 * letter.
 *
 * @type {RegExp}
 */
export const DENOM_PATTERN = /^[a-zA-Z][a-zA-Z0-9/:._-]{2,127}$/

/**
 * The base of every message builder. A builder knows the sender and produces one type of proto message (see [BIP-39](https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki)).
 */
export class MessageBuilder {
  /**
   * Creates a builder for a sender.
   *
   * @param {MessageBuilderOptions} options - Who signs the messages and which denomination is implied.
   */
  constructor (options) {
    /** @protected @type {MessageBuilderOptions} */
    this._options = options
  }

  /**
   * Normalizes an amount into a coin and validates its denomination.
   *
   * @protected
   * @param {number | bigint} amount - The amount, in base units.
   * @param {string} [denom] - The denomination; falls back to the builder's fee denomination.
   * @returns {Coin} The coin as the proto encoder expects it.
   * @throws {UnsupportedDenomError} If the denomination doesn't match the bank module's pattern.
   */
  _coin (amount, denom = this._options.feeDenom) {
    if (!DENOM_PATTERN.test(denom)) {
      throw new UnsupportedDenomError(denom)
    }

    return { denom, amount: String(amount) }
  }
}

/**
 * Builds bank MsgSend messages, possibly with several coins.
 * Docs: https://github.com/bitcoin/bips/blob/master/bip-0044.mediawiki
 */
export class SendMessageBuilder extends MessageBuilder {
  /**
   * Builds a send of one or more coins.
   *
   * @param {string} recipient - The bech32 address of the recipient.
   * @param {Coin[]} coins - The coins to send.
   * @returns {EncodedMessage} The encoded send message.
   * @throws {RangeError} If more coins are passed than a single send accepts.
   */
  build (recipient, coins) {
    if (coins.length > MAX_COINS_PER_SEND) {
      throw new RangeError(`A send may carry at most ${MAX_COINS_PER_SEND} coins.`)
    }

    return { typeUrl: MSG_TYPE_URLS.send, value: { fromAddress: this._options.sender, toAddress: recipient, amount: coins } }
  }
}

/**
 * Builds MsgDelegate messages that bond tokens to a validator.
 */

export class DelegateMessageBuilder extends MessageBuilder {
  /**
   * Builds a delegation.
   *
   * @param {string} validator - The operator address that receives the stake.
   * @param {number | bigint} amount - The amount to bond.
   * @returns {EncodedMessage} The encoded delegation.
   */
  build (validator, amount) {
    return { typeUrl: MSG_TYPE_URLS.delegate, value: { delegatorAddress: this._options.sender, validatorAddress: validator, amount: this._coin(amount) } }
  }
}

/**
 * Builds MsgUndelegate messages. The tokens become liquid only after the chain's unbonding period.
 * @extends DelegateMessageBuilder
 */
export class UndelegateMessageBuilder extends DelegateMessageBuilder {
  /**
   * Builds an undelegation.
   *
   * @param {string} validator - The operator address the stake is withdrawn from.
   * @param {number | bigint} amount - The amount to unbond.
   * @returns {EncodedMessage} The encoded undelegation.
   */
  build (validator, amount) {
    return { ...super.build(validator, amount), typeUrl: MSG_TYPE_URLS.undelegate }
  }
}

/**
 * Builds MsgBeginRedelegate messages, which move stake between two validators without waiting for unbonding.
 * @extends MessageBuilder
 */
export class RedelegateMessageBuilder extends MessageBuilder {
  /**
   * Builds a redelegation.
   *
   * @param {string} from - The operator address the stake currently sits with.
   * @param {string} to - The operator address that should receive the stake.
   * @param {number | bigint} amount - The amount to move.
   * @returns {EncodedMessage} The encoded redelegation.
   */
  build (from, to, amount) {
    return {
      typeUrl: MSG_TYPE_URLS.redelegate,
      value: { delegatorAddress: this._options.sender, validatorSrcAddress: from, validatorDstAddress: to, amount: this._coin(amount) }
    }
  }
}

/**
 * Builds one MsgWithdrawDelegatorReward per validator, so all pending rewards can be claimed in a single
 * transaction.
 * @extends {MessageBuilder}
 */
export class ClaimRewardsMessageBuilder extends MessageBuilder {
  /**
   * Builds the reward withdrawals for a set of validators.
   *
   * @param {string[]} validators - The operator addresses to claim from.
   * @returns {EncodedMessage[]} One withdrawal message per validator.
   */
  build (validators) {
    return validators.map((validatorAddress) => ({
      typeUrl: MSG_TYPE_URLS.withdrawRewards,
      value: { delegatorAddress: this._options.sender, validatorAddress }
    }))
  }
}

/**
 * Builds sends of ibc vouchers. Vouchers can't be validated against the static denom pattern alone, so the
 * builder also checks the 'ibc/' hash length.
 * @extends {SendMessageBuilder}
 */
export default class IbcVoucherSendBuilder extends SendMessageBuilder {
  /**
   * Builds a send of an ibc voucher.
   *
   * @param {string} recipient - The bech32 address of the recipient on the same chain.
   * @param {string} voucher - The 'ibc/<HASH>' denomination.
   * @param {number | bigint} amount - The amount to send, in base units of the voucher.
   * @returns {EncodedMessage} The encoded send message.
   * @throws {UnsupportedDenomError} If the voucher hash isn't 64 hex characters.
   */
  buildVoucherSend (recipient, voucher, amount) {
    if (!/^ibc\/[0-9A-F]{64}$/.test(voucher)) {
      throw new UnsupportedDenomError(voucher)
    }

    return this.build(recipient, [this._coin(amount, voucher)])
  }
}
