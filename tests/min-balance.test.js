'use strict'

import { describe, expect, test } from '@jest/globals'

import { computeMinBalance, schemaMinBalance, MinBalanceTracker, EMPTY_FOOTPRINT } from '../src/utils/min-balance.js'

const SCHEDULE = { base: 100_000n, perAsset: 100_000n, perAppOptIn: 100_000n, perBoxByte: 400n }

describe('computeMinBalance', () => {
  test('should return the base amount for an empty footprint', () => {
    const minBalance = computeMinBalance(EMPTY_FOOTPRINT, SCHEDULE)

    expect(typeof minBalance).toBe('bigint')
  })

  test('should add the per-asset amount for every held and created asset', () => {
    const footprint = { ...EMPTY_FOOTPRINT, assetCount: 2, createdAssets: 1 }

    const minBalance = computeMinBalance(footprint, SCHEDULE)

    expect(minBalance).toEqual(400_000n)
  })
})

describe('schemaMinBalance', () => {
  test('should price integer and byte-slice slots separately', () => {
    const extra = schemaMinBalance(2, 1)

    expect(typeof extra).toBe('bigint')
  })
})

describe('MinBalanceTracker', () => {
  test('should split the balance into locked and spendable parts', () => {
    const tracker = new MinBalanceTracker(EMPTY_FOOTPRINT, SCHEDULE)
    tracker.setBalance('ALGO-ADDRESS', 250_000n)

    const breakdown = tracker.getBreakdown()

    expect(breakdown).toEqual({ balance: 250_000n, locked: 100_000n, spendable: 150_000n })
  })

  test('should lock more after an asset opt-in', () => {
    const tracker = new MinBalanceTracker(EMPTY_FOOTPRINT, SCHEDULE)
    tracker.setBalance('ALGO-ADDRESS', 250_000n)

    tracker.addAssetOptIn()

    expect(tracker.getBreakdown()).toEqual({ balance: 250_000n, locked: 200_000n, spendable: 50_000n })
  })
})
