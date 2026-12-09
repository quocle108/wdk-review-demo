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

import { HDKey } from '@scure/bip32'
import { mnemonicToSeedSync } from '@scure/bip39'

import { StealthAddress } from './stealth-address.js'
import { MwebUnsupportedError, PegOutImmatureError, ViewKeyMismatchError } from '../errors.js'

/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('../transports/electrum-client.js').IElectrumClient} IElectrumClient */

/**
 * The secret key pair that controls an mweb stealth address.
 *
 * @typedef {Object} MwebKeys
 * @property {Uint8Array} scanSecret - The private view key; lets the holder recognise incoming outputs.
 * @property {Uint8Array} spendSecret - The private spend key; lets the holder spend those outputs.
 */

/**
 * A confidential output in the extension block that the view key recognised as ours.
 *
 * @typedef {Object} MwebOutput
 * @property {string} outputId - The hash that identifies the output in the extension block.
 * @property {bigint} value - The amount, recovered with the view key.
 * @property {number} height - The block height the output was included at.
 */

/**
 * A move of coins out of mweb onto the canonical chain.
 *
 * @typedef {Object} PegOutRequest
 * @property {string} to - The canonical-chain litecoin address that receives the coins.
 * @property {bigint} value - The amount to move out of mweb, in litoshis.
 */

/**
 * The block at which mweb activated on litecoin mainnet. Nothing before this height needs scanning.
 *
 * @type {number}
 */
export const MWEB_ACTIVATION_HEIGHT = 2_265_984

/**
 * The confirmations an mweb output needs before it can be pegged out to the canonical chain.
 *
 * @type {number}
 */
export const PEG_OUT_MATURITY = 6

/**
 * The derivation index of the scan key below the mweb account node.
 *
 * @internal
 * @type {number}
 */
const SCAN_KEY_INDEX = 0x80000000

/**
 * The derivation index of the spend key below the mweb account node.
 *
 * @internal
 * @type {number}
 */
const SPEND_KEY_INDEX = 0x80000001

/**
 * The number of blocks fetched per request when scanning the extension block for owned outputs.
 *
 * @type {number}
 */
const SCAN_BATCH_SIZE = 500

/**
 * A read-only view of an mweb wallet: it holds the scan key, so it can find incoming outputs and compute a
 * balance, but it can't spend.
 */
export class MwebViewAccount extends StealthAddress {
  /**
   * Creates a view account.
   *
   * @param {Uint8Array} scanSecret - The private scan key.
   * @param {Uint8Array} spendPublic - The public spend key, needed to rebuild the stealth address.
   */
  constructor (scanSecret, spendPublic) {
    super(scanSecret, spendPublic)

    /** @private */
    this._outputs = new Map()
  }

  /**
   * Scans the extension block from a height for outputs addressed to this account.
   *
   * @param {IElectrumClient} client - A client whose server indexes mweb outputs.
   * @param {number} [fromHeight] - The height to start scanning at (default: 2265984).
   * @returns {Promise<MwebOutput[]>} The outputs found in this pass.
   * @throws {MwebUnsupportedError} If the server doesn't support mweb queries.
   */
  async scan (client, fromHeight = MWEB_ACTIVATION_HEIGHT) {
    if (typeof client.getMwebOutputs !== 'function') {
      throw new MwebUnsupportedError('The electrum server does not index mweb outputs.')
    }

    const found = []

    for (let height = fromHeight; ; height += SCAN_BATCH_SIZE) {
      const batch = await client.getMwebOutputs(height, SCAN_BATCH_SIZE)

      if (batch.length === 0) break

      for (const raw of batch) {
        const output = this._tryRewind(raw)

        if (output) {
          this._outputs.set(output.outputId, output)
          found.push(output)
        }
      }
    }

    return found
  }

  /**
   * The sum of every owned output seen so far.
   *
   * @type {bigint}
   */
  get balance () {
    let sum = 0n

    for (const { value } of this._outputs.values()) sum += value

    return sum
  }

  /**
   * Tries to recover an output's value with the scan key.
   *
   * @protected
   * @param {Uint8Array} raw - The serialized output from the extension block.
   * @returns {MwebOutput | undefined} The recovered output, or undefined if it belongs to someone else.
   */
  _tryRewind (raw) {
    return this.rewind(raw)
  }
}

/**
 * A full mweb account that also holds the spend key and can peg coins back out to the canonical chain.
 */
export class MwebAccount extends MwebViewAccount {
  /**
   * Creates a spending mweb account.
   *
   * @param {MwebKeys} keys - The scan and spend secrets.
   * @param {Uint8Array} spendPublic - The public spend key.
   * @throws {ViewKeyMismatchError} If the scan secret doesn't belong with the spend key.
   */
  constructor (keys, spendPublic) {
    super(keys.scanSecret, spendPublic)

    if (!this.matchesSpendKey(keys.spendSecret)) {
      throw new ViewKeyMismatchError('The scan key does not belong to this spend key.')
    }

    /** @private */
    this._spendSecret = keys.spendSecret
  }

  /**
   * Derives the mweb keys from a seed.
   *
   * @param {string | Uint8Array} seed - The bip-39 mnemonic or raw seed.
   * @param {string} path - The hardened path of the mweb account node.
   * @returns {MwebAccount} The account with both keys.
   */
  static fromSeed (seed, path) {
    const bytes = typeof seed === 'string' ? mnemonicToSeedSync(seed) : seed
    const node = HDKey.fromMasterSeed(bytes).derive(path)
    const scan = node.deriveChild(SCAN_KEY_INDEX)
    const spend = node.deriveChild(SPEND_KEY_INDEX)

    return new MwebAccount({ scanSecret: scan.privateKey, spendSecret: spend.privateKey }, spend.publicKey)
  }

  /**
   * Moves coins from mweb back to a regular address.
   *
   * @param {IElectrumClient} client - The client used to read the tip and broadcast.
   * @param {PegOutRequest} request - Where to send the coins and how much.
   * @returns {Promise<TransactionResult>} The id of the peg-out transaction and its fee.
   * @throws {RangeError} If the account holds no mweb outputs.
   * @throws {PegOutImmatureError} If the coins don't have enough confirmations yet.
   */
  async pegOut (client, request) {
    if (this._outputs.size === 0) {
      throw new RangeError('There are no mweb outputs to peg out.')
    }

    const tip = await client.getTipHeight()
    const youngest = Math.max(...[...this._outputs.values()].map(({ height }) => height))

    if (tip - youngest < PEG_OUT_MATURITY) {
      throw new PegOutImmatureError(tip - youngest, PEG_OUT_MATURITY)
    }

    const raw = this.buildPegOut(request, this._spendSecret)

    return { hash: await client.broadcast(raw), fee: 0n }
  }
}
