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

import { address as ltcAddress, payments } from 'bitcoinjs-lib'

import { DUST_LIMITS, LITECOIN_MAINNET } from '../constants.js'
import { InvalidLitecoinAddressError } from '../errors.js'

/** @typedef {import('bitcoinjs-lib').Network} Network */

/**
 * The size and dust properties of one litecoin output script type.
 *
 * @typedef {Object} ScriptTypeInfo
 * @property {string} name - The descriptor-style name of the script type, such as 'wpkh'.
 * @property {number} inputVbytes - The virtual size of a typical input spending this type.
 * @property {bigint} dustLimit - The smallest relayable output of this type, in litoshis.
 */

/**
 * @type {number}
 */
export const LEGACY_SCRIPT_HASH_VERSION = 0x05

/**
 * Size and dust facts for each script type the wallet can pay to.
 *
 * @type {Readonly<Record<string, ScriptTypeInfo>>}
 */
export const SCRIPT_TYPES = Object.freeze({
  p2pkh: { name: 'pkh', inputVbytes: 148, dustLimit: DUST_LIMITS.p2pkh },
  p2sh: { name: 'sh-wpkh', inputVbytes: 91, dustLimit: DUST_LIMITS.p2wpkh },
  p2wpkh: { name: 'wpkh', inputVbytes: 68, dustLimit: DUST_LIMITS.p2wpkh },
  p2tr: { name: 'tr', inputVbytes: 58, dustLimit: DUST_LIMITS.p2tr }
})

/**
 * The witness version used by taproot outputs.
 *
 * @private
 * @internal
 * @type {number}
 */
const TAPROOT_WITNESS_VERSION = 1

/**
 * A parsed litecoin address. Subclasses represent one script type each and know how to rebuild their output
 * script.
 */
export class LitecoinAddress {
  /**
   * Wraps an address string.
   *
   * @param {string} value - The address as the user entered it.
   * @param {Network | undefined} network - The network the address must belong to (default: mainnet).
   */
  constructor (value, network = LITECOIN_MAINNET) {
    /**
     * The normalized address string.
     *
     * @protected
     * @type {string}
     */
    this._value = value

    /**
     * The network the address was validated against.
     *
     * @protected
     * @type {import('bitcoinjs-lib').Network}
     */
    this._network = network
  }

  /**
   * The output script that pays to this address.
   *
   * @type {Uint8Array}
   */
  get outputScript () {
    return ltcAddress.toOutputScript(this._value, this._network)
  }

  /**
   * Size and dust facts for the address's script type.
   *
   * @type {{ name: string, inputVbytes: number, dustLimit: bigint }}
   */
  get scriptType () {
    throw new TypeError('Subclasses must report their script type.')
  }

  /**
   * Returns the address string.
   *
   * @returns {string} The normalized address.
   */
  toString () {
    return this._value
  }
}

/**
 * A legacy pay-to-public-key-hash address, starting with 'L' on mainnet.
 */

export class P2pkhAddress extends LitecoinAddress {
  /**
   * Size and dust facts for p2pkh outputs.
   *
   * @type {ScriptTypeInfo}
   */
  get scriptType () {
    return SCRIPT_TYPES.p2pkh
  }
}

/**
 * A pay-to-script-hash address ('M…'), almost always a nested segwit wrapper in practice.
 */

export class P2shAddress extends LitecoinAddress {
  /**
   * Size and dust facts for nested segwit outputs.
   *
   * @type {ScriptTypeInfo}
   */
  get scriptType () {
    return SCRIPT_TYPES.p2sh
  }
}

/**
 * A p2sh address written with the old '3' version byte. It is converted to the 'M' form on construction so
 * the rest of the wallet only sees one encoding.
 * Reference: [SLIP-10](https://github.com/satoshilabs/slips/blob/master/slip-0010.md)
 */
export class LegacyP2shAddress extends P2shAddress {
  /**
   * Converts an old-style script hash address.
   *
   * @param {string} value - The '3…' address.
   * @param {Network} [network] - The network to re-encode for (default: mainnet).
   * @throws {InvalidLitecoinAddressError} If the address doesn't use the legacy script hash version.
   */
  constructor (value, network = LITECOIN_MAINNET) {
    const { version, hash } = ltcAddress.fromBase58Check(value)

    if (version !== LEGACY_SCRIPT_HASH_VERSION) {
      throw new InvalidLitecoinAddressError(`'${value}' is not a legacy p2sh address.`)
    }

    super(payments.p2sh({ hash, network }).address, network)
  }
}

/**
 * A native segwit v0 address ('ltc1q…'), the wallet's default receive type.
 * @extends {LitecoinAddress}
 */
export class P2wpkhAddress extends LitecoinAddress {
  /**
   * Size and dust facts for native segwit outputs.
   *
   * @type {ScriptTypeInfo}
   */
  get scriptType () {
    return SCRIPT_TYPES.p2wpkh
  }
}

/**
 * A taproot address ('ltc1p…'). Litecoin activated taproot alongside mweb, so these can be paid to but the
 * wallet doesn't derive them itself.
 * @extends LitecoinAddress
 */
export class P2trAddress extends LitecoinAddress {
  /**
   * Size and dust facts for taproot outputs.
   *
   * @type {ScriptTypeInfo}
   */
  get scriptType () {
    return SCRIPT_TYPES.p2tr
  }

  /**
   * The witness version encoded in the address.
   *
   * @type {number}
   */

  get witnessVersion () {
    return TAPROOT_WITNESS_VERSION
  }
}

/**
 * Parses an address string into the matching address class.
 *
 * @param {string} value - The address to parse.
 * @param {Network} [network] - The network the address must belong to (default: mainnet).
 * @returns {LitecoinAddress} A typed address.
 * @throws {InvalidLitecoinAddressError} If the address can't be decoded for the network.
 */
export function parseAddress (value, network = LITECOIN_MAINNET) {
  if (value.startsWith('3')) return new LegacyP2shAddress(value, network)

  try {
    const { version, data } = ltcAddress.fromBech32(value)

    return version === 0 && data.length === 20 ? new P2wpkhAddress(value, network) : new P2trAddress(value, network)
  } catch {}

  try {
    const { version } = ltcAddress.fromBase58Check(value)

    return version === network.pubKeyHash ? new P2pkhAddress(value, network) : new P2shAddress(value, network)
  } catch (error) {
    throw new InvalidLitecoinAddressError(`'${value}' is not a litecoin address.`, { cause: error })
  }
}
