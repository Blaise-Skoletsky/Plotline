import { describe, expect, it } from 'vitest'
import { bucketsOf, lastPeriods, spanBefore, spanName, timeLabels } from './CashFlow.periods'

const today = '2026-12-21'

describe('periods', () => {
  it('lists quarters ending with the current one', () => {
    expect(lastPeriods('quarter', today, 2)).toEqual([
      { from: '2026-07-01', to: '2026-09-30', name: 'Q3 2026', short: 'Q3 26' },
      { from: '2026-10-01', to: '2026-12-31', name: 'Q4 2026', short: 'Q4 26' }
    ])
  })
  it('compares a running period with the same days of the one before', () => {
    expect(spanBefore({ from: '2026-12-01', to: '2026-12-31' }, today)).toEqual({ from: '2026-11-01', to: '2026-11-21' })
    expect(spanBefore({ from: '2026-01-01', to: '2026-12-31' }, today)).toEqual({ from: '2025-01-01', to: '2025-12-21' })
    expect(spanBefore({ from: '2026-03-01', to: '2026-03-31' }, '2026-03-31')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
  })
  it('compares a finished period with the whole one before', () => {
    expect(spanBefore({ from: '2026-11-01', to: '2026-11-30' }, today)).toEqual({ from: '2026-10-01', to: '2026-10-31' })
    expect(spanBefore({ from: '2026-07-01', to: '2026-09-30' }, today)).toEqual({ from: '2026-04-01', to: '2026-06-30' })
    expect(spanBefore({ from: '2026-11-10', to: '2026-11-16' }, today)).toEqual({ from: '2026-11-03', to: '2026-11-09' })
  })
  it('compares only the days so far when chosen dates end in the future', () => {
    expect(spanBefore({ from: '2026-12-12', to: '2026-12-31' }, today)).toEqual({ from: '2026-12-02', to: '2026-12-11' })
  })
  it('cuts a range into buckets that cover it with no gap', () => {
    expect(bucketsOf({ from: '2026-11-01', to: '2026-11-30' }).map((b) => [b.from, b.to])).toEqual([
      ['2026-11-01', '2026-11-07'], ['2026-11-08', '2026-11-14'], ['2026-11-15', '2026-11-21'], ['2026-11-22', '2026-11-28'], ['2026-11-29', '2026-11-30']
    ])
    expect(bucketsOf({ from: '2026-09-10', to: today }).map((b) => [b.from, b.to])).toEqual([
      ['2026-09-10', '2026-09-30'], ['2026-10-01', '2026-10-31'], ['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-21']
    ])
  })
  it('writes months where they start and the year in January', () => {
    const days = ['2026-11-20', '2026-12-01', '2026-12-15', '2027-01-03', '2027-02-01', '2027-03-01', '2027-03-09']
    expect(timeLabels(days)).toEqual(['', 'Dec', '', '2027', 'Feb', 'Mar', ''])
  })
  it('names a whole month by its name', () => {
    expect(spanName({ from: '2026-11-01', to: '2026-11-30' })).toBe('November 2026')
    expect(spanName({ from: '2026-11-01', to: '2026-11-21' })).toBe('Nov 1 to Nov 21')
  })
})
