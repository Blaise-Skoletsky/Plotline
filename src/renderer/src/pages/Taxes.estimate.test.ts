import { describe, expect, it } from 'vitest'
import type { Category, Settings, TaxFacts } from '@shared/types'
import { estimate } from './Taxes.estimate'

const settings = (salary: number, patch: Partial<Settings> = {}): Settings => ({ theme: 'system', filingStatus: 'single', stateTaxRate: 0.05, birthYear: 1990, grossSalary: salary * 100, retirementContributionRate: 0, ...patch })
const facts = (patch: Partial<TaxFacts> = {}): TaxFacts => ({
  year: 2026, netWages: 0, interest: 0, dividends: 0, realizedShortTerm: 0, realizedLongTerm: 0, gainsIncomplete: false, mortgageInterest: 0, studentLoanInterest: 0, taxPayments: 0, deductibleSpending: [], ...patch
})
const spent = (id: string, dollars: number) => ({ category: { id } as Category, total: dollars * 100 })

describe('the tax estimate', () => {
  it('shrinks the state tax deduction above the income limit, down to $10,000', () => {
    expect(estimate(2026, facts(), settings(500_000, { stateTaxRate: 0.09 })).items.state).toBeCloseTo(40_400)
    // $550,000 is $45,000 over the $505,000 limit, which takes away 30% of that.
    expect(estimate(2026, facts(), settings(550_000, { stateTaxRate: 0.09 })).items.state).toBeCloseTo(40_400 - 13_500)
    expect(estimate(2026, facts(), settings(900_000)).items.state).toBe(10_000)
  })
  it('counts giving only above half a percent of income from 2026 on', () => {
    const given = facts({ deductibleSpending: [spent('charity', 5_000)] })
    expect(estimate(2026, given, settings(100_000)).items.giving).toBeCloseTo(4_500)
    expect(estimate(2025, given, settings(100_000)).items.giving).toBe(5_000)
    expect(estimate(2026, facts({ deductibleSpending: [spent('charity', 100)] }), settings(100_000)).items.giving).toBe(0)
  })
})
