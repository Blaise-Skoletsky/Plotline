import { describe, expect, it } from 'vitest'
import type { Cadence } from '@shared/types'
import { addDays, addMonths } from './dates'
import { detectRecurring, type Charge } from './recurring'

const TODAY = '2026-06-15'
let next = 0
const charge = (merchant: string, date: string, amount: number, categoryId = 'subscriptions'): Charge => ({ id: `t${next++}`, accountId: 'card', merchant, date, amount, categoryId })
const monthly = (merchant: string, last: string, amounts: number[], categoryId?: string): Charge[] =>
  amounts.map((amount, i) => charge(merchant, addMonths(last, i - amounts.length + 1), amount, categoryId))
const every = (merchant: string, days: number, count: number, last: string, amount: number, categoryId?: string): Charge[] =>
  Array.from({ length: count }, (_, i) => charge(merchant, addDays(last, -days * (count - 1 - i)), amount, categoryId))

describe('finding recurring charges', () => {
  it.each<[Cadence, Charge[], string]>([
    ['weekly', every('Farm box', 7, 8, '2026-06-10', -2850), '2026-06-17'],
    ['biweekly', every('Payroll', 14, 8, '2026-06-05', 250_000, 'paychecks'), '2026-06-19'],
    ['monthly', monthly('Netflix', '2026-06-09', [-1549, -1549, -1549, -1549]), '2026-07-09'],
    ['quarterly', [charge('Lenses', '2025-11-11', -8600), charge('Lenses', '2026-02-11', -8600), charge('Lenses', '2026-05-11', -8600)], '2026-08-11'],
    ['yearly', [charge('Prime', '2025-02-18', -13_900), charge('Prime', '2026-02-18', -13_900)], '2027-02-18']
  ])('knows a %s charge and when the next one comes', (cadence, charges, nextDate) => {
    expect(detectRecurring(charges, TODAY)).toMatchObject([{ cadence, nextDate, amount: charges[0]!.amount, occurrences: charges.length, priceChange: null }])
  })

  it('allows for weekends moving a charge by a few days', () => {
    const rent = ['2026-01-02', '2026-02-02', '2026-03-01', '2026-04-01', '2026-05-01', '2026-06-01'].map((date) => charge('Rent', date, -184_000, 'rent'))
    expect(detectRecurring(rent, TODAY)).toMatchObject([{ cadence: 'monthly', nextDate: '2026-07-01' }])
  })

  it('keeps the end of the month as the due day after a short month', () => {
    const charges = ['2025-12-31', '2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'].map((date) => charge('Storage', date, -9000))
    expect(detectRecurring(charges, '2026-05-05')[0]?.nextDate).toBe('2026-05-31')
  })

  it('finds a bill whose amount changes with the season, without calling that a price change', () => {
    expect(detectRecurring(monthly('Power', '2026-06-12', [-11_800, -10_900, -9200, -7400, -6200, -7100], 'gas-electric'), TODAY)).toMatchObject([{ cadence: 'monthly', priceChange: null }])
  })

  it('flags a price rise until the new price is the usual one', () => {
    expect(detectRecurring(monthly('Netflix', '2026-06-09', [-1549, -1549, -1549, -1799]), TODAY)[0]?.priceChange).toEqual({ from: -1549, to: -1799 })
    expect(detectRecurring(monthly('Netflix', '2026-06-09', [-1549, -1549, -1549, -1599]), TODAY)[0]?.priceChange).toBeNull()
    expect(detectRecurring(monthly('Netflix', '2026-06-09', [-1549, -1799, -1799, -1799]), TODAY)[0]?.priceChange).toBeNull()
  })

  it('leaves out places visited often', () => {
    const visits = [1, 4, 6, 11, 13, 17, 20, 25, 27, 31, 34, 38, 41]
    expect(detectRecurring(visits.map((d, i) => charge('Safeway', addDays('2026-05-01', d), -2000 - i * 410, 'groceries')), TODAY)).toEqual([])
    const saturdays = [-6400, -3100, -8800, -4500, -7200, -2900].map((amount, i) => charge("Trader Joe's", addDays('2026-05-09', i * 7), amount, 'groceries'))
    expect(detectRecurring(saturdays, '2026-06-14')).toEqual([])
  })

  it('is not fooled by similar totals at a shop, but finds a subscription among its purchases', () => {
    const similar = monthly('Whole Foods', '2026-06-02', [-7313, -7069, -6723, -6778, -6722, -7270], 'groceries')
    const visits = [3, 10, 24, 41, 58, 77, 90, 118, 131].map((d, i) => charge('Whole Foods', addDays('2026-01-04', d), -2400 - i * 390, 'groceries'))
    expect(detectRecurring([...similar, ...visits], TODAY)).toEqual([])
    const prime = monthly('Amazon', '2026-06-02', [-1499, -1499, -1499, -1499, -1499], 'shopping')
    const orders = [3, 10, 24, 41, 58, 77, 90, 118, 131].map((d, i) => charge('Amazon', addDays('2026-01-04', d), -2400 - i * 1900, 'shopping'))
    expect(detectRecurring([...prime, ...orders], TODAY)).toMatchObject([{ cadence: 'monthly', amount: -1499 }])
  })

  it('drops a subscription that stopped', () => {
    const charges = monthly('Max', '2026-04-23', [-1699, -1699, -1699, -1699])
    expect(detectRecurring(charges, '2026-05-28')).toHaveLength(1)
    expect(detectRecurring(charges, TODAY)).toEqual([])
  })

  it('separates two subscriptions billed by one company', () => {
    const charges = [...monthly('Apple', '2026-06-03', [-299, -299, -299, -299]), ...monthly('Apple', '2026-06-12', [-1099, -1099, -1099, -1099])]
    expect(detectRecurring(charges, TODAY).map((r) => r.amount).sort((a, b) => a - b)).toEqual([-1099, -299])
  })

  it('keeps two subscriptions of one company apart when the owner changes how often one repeats', () => {
    const charges = [...monthly('Apple', '2026-06-03', [-299, -299, -299, -299]), ...monthly('Apple', '2026-06-12', [-1099, -1099, -1099, -1099])]
    const [first] = detectRecurring(charges, TODAY)
    const after = detectRecurring(charges, TODAY, new Map([[first!.id, { cadence: 'yearly' as const, byHand: false }]]))
    expect(after.map((r) => [r.amount, r.cadence])).toEqual([[-299, 'yearly'], [-1099, 'monthly']])
  })

  it('keeps the id of a subscription when an unrelated older purchase repeats', () => {
    const charges = [charge('Apple', '2026-01-20', -5000), ...monthly('Apple', '2026-06-03', [-299, -299, -299, -299]), ...monthly('Apple', '2026-06-12', [-1099, -1099, -1099, -1099])]
    const ids = (list: Charge[]) => Object.fromEntries(detectRecurring(list, TODAY).map((r) => [r.amount, r.id]))
    expect(ids([...charges, charge('Apple', '2026-06-14', -5000)])).toEqual(ids(charges))
  })
})
