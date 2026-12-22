import { describe, expect, it } from 'vitest'
import type { Holding } from '@shared/types'
import { portfolioTotals, positions } from './Investments.positions'

const holding = (id: string, patch: Partial<Holding>): Holding => ({ id, accountId: id, accountName: id, ticker: 'VTI', name: 'Fund', assetClass: 'etf', quantity: 1, price: 10, value: 1000, costBasis: 800, dayChange: 10, prices: [], ...patch })

describe('positions', () => {
  it('adds the same ticker up across accounts', () => {
    expect(positions([holding('a', {}), holding('b', { value: 3000, costBasis: 3200, quantity: 3 })], true)).toMatchObject([{ id: 'VTI', value: 4000, cost: 4000, gain: 0, quantity: 4, dayChange: 20 }])
    expect(positions([holding('a', {}), holding('b', {})], false)).toHaveLength(2)
  })
  it('never treats a missing cost as zero', () => {
    const rows = [holding('a', {}), holding('b', { costBasis: null })]
    expect(positions(rows, true)).toMatchObject([{ value: 2000, cost: null, gain: null, gainShare: null }])
    expect(portfolioTotals(rows)).toMatchObject({ value: 2000, cost: 800, gain: 200, gainShare: 0.25, missingValue: 1000 })
  })
  it('does not count cash as missing a cost', () => {
    expect(portfolioTotals([holding('a', { assetClass: 'cash', costBasis: null, dayChange: null })])).toMatchObject({ value: 1000, gain: null, day: null, missing: [] })
  })
})
