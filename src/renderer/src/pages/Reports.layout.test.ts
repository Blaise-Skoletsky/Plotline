import { describe, expect, it } from 'vitest'
import type { Category, CategoryTotal } from '@shared/types'
import { layoutFlow } from './Reports.layout'

const row = (id: string, kind: Category['kind'], group: string, total: number): CategoryTotal => ({ category: { id, name: id, kind, group, emoji: '', builtin: true }, total, count: 1 })
const values = (totals: CategoryTotal[]) => Object.fromEntries((layoutFlow(totals, 0, 900)?.nodes ?? []).map((n) => [n.id, n.value]))

describe('layoutFlow', () => {
  it('sends what was not spent to saved', () => {
    expect(values([row('pay', 'income', 'Income', 5000), row('rent', 'expense', 'Home', 2000), row('power', 'expense', 'Home', 500), row('food', 'expense', 'Food', 700)]))
      .toEqual({ 'in:pay': 5000, hub: 5000, saved: 1800, 'group:Home': 2500, 'group:Food': 700, 'out:rent': 2000, 'out:power': 500, 'out:food': 700 })
  })
  it('draws on savings when spending is larger, and counts a refund as money in', () => {
    expect(values([row('pay', 'income', 'Income', 1000), row('rent', 'expense', 'Home', 1500), row('clothes', 'expense', 'Shopping', -100)]))
      .toMatchObject({ 'in:pay': 1000, 'in:clothes': 100, drawn: 400, hub: 1500 })
  })
  it('keeps every node inside the drawing', () => {
    const layout = layoutFlow([row('pay', 'income', 'Income', 9000), ...Array.from({ length: 30 }, (_, i) => row(`c${i}`, 'expense', `g${i % 7}`, 200 + i))], 0, 900)
    for (const n of layout?.nodes ?? []) { expect(n.y).toBeGreaterThanOrEqual(-0.001); expect(n.y + n.height).toBeLessThanOrEqual((layout?.height ?? 0) + 0.001) }
  })
  it('has nothing to draw without money', () => { expect(layoutFlow([], 0, 900)).toBeNull() })
})
