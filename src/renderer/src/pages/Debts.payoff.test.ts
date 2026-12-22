import { describe, expect, it } from 'vitest'
import { planPayoff, type PlanDebt } from './Debts.payoff'

const debt = (id: string, balance: number, apr: number, minimum: number): PlanDebt => ({ id, name: id, balance, apr, minimum })

describe('planPayoff', () => {
  it('matches a hand-worked schedule: $1,000 at 12% paying $100 a month', () => {
    const plan = planPayoff([debt('loan', 100_000, 0.12, 10_000)], 0, 'rate')
    expect(plan.balances).toEqual([100_000, 91_000, 81_910, 72_729, 63_456, 54_091, 44_632, 35_078, 25_429, 15_683, 5_840, 0])
    expect(plan.interest).toBe(5_898)
    expect(plan.months).toBe(11)
  })

  const pair = [debt('small', 10_000, 0, 2_000), debt('costly', 20_000, 0.24, 2_000)]

  it('sends the extra to the highest rate first, then rolls what is freed into the next debt', () => {
    const plan = planPayoff(pair, 6_000, 'rate')
    expect(plan.balances).toEqual([30_000, 20_400, 10_648, 741, 0])
    expect(plan.interest).toBe(741)
    expect(plan.paidOff.map((d) => [d.id, d.month])).toEqual([['costly', 3], ['small', 4]])
  })

  it('sends the extra to the smallest balance first', () => {
    const plan = planPayoff(pair, 6_000, 'balance')
    expect(plan.balances).toEqual([30_000, 20_400, 10_768, 983, 0])
    expect(plan.interest).toBe(1_003)
    expect(plan.paidOff.map((d) => [d.id, d.month])).toEqual([['small', 2], ['costly', 4]])
  })

  it('leaves a finished debt\'s payment unused when only minimums are paid', () => {
    const plan = planPayoff([debt('a', 4_000, 0, 2_000), debt('b', 8_000, 0, 2_000)], 0, 'minimums')
    expect(plan.balances).toEqual([12_000, 8_000, 4_000, 2_000, 0])
  })

  it('says so when the payment does not cover the interest', () => {
    const plan = planPayoff([debt('card', 100_000, 0.24, 1_000)], 0, 'rate')
    expect(plan.months).toBeNull()
    expect(plan.paidOff).toEqual([])
  })

  it('has nothing to do when nothing is owed', () => {
    expect(planPayoff([debt('card', 0, 0.24, 1_000)], 5_000, 'rate')).toEqual({ balances: [0], interest: 0, months: 0, paidOff: [] })
  })
})
