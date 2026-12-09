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

import { PublicKey } from '@solana/web3.js'

/** @typedef {import('@solana/web3.js').Connection} Connection */

/**
 * The spl token program that owns a mint.
 *
 * @typedef {'token' | 'token-2022'} TokenProgramKind
 */

/**
 * An associated token account of the wallet.
 *
 * @typedef {Object} AssociatedTokenAccount
 * @property {string} address - The base58 address of the token account.
 * @property {string} mint - The mint the account holds.
 * @property {TokenProgramKind} program - The token program that owns the mint.
 * @property {boolean} exists - Whether the account has been created on chain.
 */

/**
 * The rent the wallet must pay to open the token accounts a swap needs.
 *
 * @typedef {Object} AccountOpeningCost
 * @property {number} accountsToCreate - How many associated token accounts are missing.
 * @property {bigint} rentLamports - The rent-exempt deposit for all of them together.
 */

/**
 * The program ids of the two spl token programs.
 *
 * @typedef {Object} TokenProgramIds
 * @property {string} token - The id of the original spl token program.
 * @property {string} token2022 - The id of the token-2022 program.
 * @property {string} associatedToken - The id of the associated token account program.
 */

/**
 * The program ids used to derive associated token accounts.
 *
 * @type {TokenProgramIds}
 */
export const TOKEN_PROGRAM_IDS = {
  token: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  token2022: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  associatedToken: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
}

/**
 * The size in bytes of a classic spl token account, used to compute its rent.
 *
 * @type {number}
 */
const TOKEN_ACCOUNT_SIZE = 165

export default class TokenAccountResolver {
  /**
   * Creates a resolver for the token accounts of one owner.
   *
   * @param {Connection} connection - The solana rpc connection.
   * @param {string} owner - The base58 public key of the wallet.
   */
  constructor (connection, owner) {
    /**
     * The rpc connection.
     *
     * @protected
     * @type {Connection}
     */
    this._connection = connection

    /**
     * The wallet public key.
     *
     * @protected
     * @type {string}
     */
    this._owner = owner

    /**
     * The token accounts resolved so far, keyed by mint.
     *
     * @protected
     * @type {Map<string, AssociatedTokenAccount>}
     */
    this._accounts = new Map()

    /**
     * The token program of each mint, read from the mint account owner.
     *
     * @protected
     * @type {Map<string, TokenProgramKind>}
     */
    this._programs = new Map()

    /**
     * The rent-exempt minimum of a token account, read once per instance.
     *
     * @protected
     * @type {bigint | undefined}
     */
    this._rentPerAccount = undefined

    /**
     * The opening cost computed by the last call to `openingCost`.
     *
     * @protected
     * @type {AccountOpeningCost | undefined}
     */
    this._lastCost = undefined
  }

  /**
   * Returns the associated token account of the wallet for a mint.
   *
   * @param {string} mint - The base58 mint address.
   * @returns {Promise<AssociatedTokenAccount>} The account address and whether it already exists.
   */
  async resolve (mint) {
    if (!this._accounts.has(mint)) {
      const program = await this._programOf(mint)
      const programId = program === 'token-2022' ? TOKEN_PROGRAM_IDS.token2022 : TOKEN_PROGRAM_IDS.token
      const [address] = PublicKey.findProgramAddressSync(
        [new PublicKey(this._owner).toBuffer(), new PublicKey(programId).toBuffer(), new PublicKey(mint).toBuffer()],
        new PublicKey(TOKEN_PROGRAM_IDS.associatedToken)
      )
      const info = await this._connection.getAccountInfo(address)

      this._accounts.set(mint, { address: address.toBase58(), mint, program, exists: info !== null })
    }

    return this._accounts.get(mint)
  }

  /**
   * Works out the rent the wallet must deposit before swapping between two mints.
   *
   * @param {string[]} mints - The mints the swap reads from or writes to.
   * @returns {Promise<AccountOpeningCost>} The number of missing accounts and their total rent.
   */
  async openingCost (mints) {
    this._rentPerAccount ??= BigInt(await this._connection.getMinimumBalanceForRentExemption(TOKEN_ACCOUNT_SIZE))

    const accounts = await Promise.all(mints.map((mint) => this.resolve(mint)))
    const missing = accounts.filter((a) => !a.exists).length

    this._lastCost = { accountsToCreate: missing, rentLamports: BigInt(missing) * this._rentPerAccount }

    return this._lastCost
  }

  /**
   * Marks a token account as created after a swap opened it.
   *
   * @param {string} mint - The mint whose account now exists.
   */
  markCreated (mint) {
    const account = this._accounts.get(mint)

    if (account) {
      account.exists = true
    }
  }

  /** @private */
  async _programOf (mint) {
    if (!this._programs.has(mint)) {
      const info = await this._connection.getAccountInfo(new PublicKey(mint))
      const owner = info?.owner.toBase58()

      this._programs.set(mint, owner === TOKEN_PROGRAM_IDS.token2022 ? 'token-2022' : 'token')
    }

    return this._programs.get(mint)
  }
}
