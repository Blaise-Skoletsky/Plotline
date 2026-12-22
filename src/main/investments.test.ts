import { describe, expect, it } from 'vitest'
import { realizedGains, type Trade } from './investments'

const buy = (date: string, quantity: number, cost: number): Trade => ({ date, quantity, amount: -cost, basisKnown: true })
const sell = (date: string, quantity: number, proceeds: number): Trade => ({ date, quantity: -quantity, amount: proceeds, basisKnown: true })

describe('realized gains', () => {
  it('sells the oldest shares first and splits short from long term', () => {
    const trades = [buy('2024-01-10', 10, 100_000), buy('2026-02-01', 10, 200_000), sell('2026-05-01', 15, 375_000)]
    // 10 shares held over two years gain 2,500 - 1,000. 5 held three months gain 1,250 - 1,000.
    expect(realizedGains(trades, 2026)).toEqual({ longTerm: 150_000, shortTerm: 25_000, incomplete: false })
  })
  it('needs more than a year for long term', () => {
    expect(realizedGains([buy('2025-05-01', 1, 1000), sell('2026-05-01', 1, 1500)], 2026)).toMatchObject({ shortTerm: 500, longTerm: 0 })
    expect(realizedGains([buy('2025-05-01', 1, 1000), sell('2026-05-02', 1, 1500)], 2026)).toMatchObject({ shortTerm: 0, longTerm: 500 })
  })
  it('counts only the asked year but remembers shares sold before it', () => {
    const trades = [buy('2023-01-01', 5, 500), buy('2024-01-01', 5, 1000), sell('2025-03-01', 5, 900), sell('2026-03-01', 5, 1600)]
    expect(realizedGains(trades, 2025).longTerm).toBe(400)
    expect(realizedGains(trades, 2026).longTerm).toBe(600)
  })
  it('treats a stock split as more shares at a lower cost each', () => {
    const split: Trade = { date: '2025-06-01', quantity: 10, amount: 0, basisKnown: false, split: true }
    expect(realizedGains([buy('2024-01-10', 10, 100_000), split, sell('2026-03-01', 10, 60_000)], 2026)).toEqual({ longTerm: 10_000, shortTerm: 0, incomplete: false })
  })
  it('says so when the cost of sold shares is not on file', () => {
    expect(realizedGains([sell('2026-03-01', 5, 1600)], 2026)).toEqual({ shortTerm: 0, longTerm: 0, incomplete: true })
    const movedIn: Trade = { date: '2025-01-01', quantity: 5, amount: 0, basisKnown: false }
    expect(realizedGains([movedIn, sell('2026-03-01', 5, 1600)], 2026)).toEqual({ shortTerm: 0, longTerm: 0, incomplete: true })
    expect(realizedGains([movedIn], 2026).incomplete).toBe(false)
  })
})
