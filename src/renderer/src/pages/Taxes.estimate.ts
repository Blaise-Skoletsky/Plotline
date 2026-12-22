import type { Settings, TaxFacts } from '@shared/types'
import { estimateTax, retirementContributionLimit } from '@shared/tax'

/**
 * State and local tax that may be itemized. Public Law 119-21 sets $40,000 for 2025, less 30% of income over $500,000 but never below $10,000.
 * Both the cap and the income limit rise 1% a year.
 */
function stateTaxCap(year: number, income: number): number {
  const growth = 1.01 ** Math.max(0, year - 2025)
  return Math.max(10_000, 40_000 * growth - 0.3 * Math.max(0, income - 500_000 * growth))
}
/** The same law counts gifts to charity only above this share of income, from 2026 on. */
export const givingFloor = (year: number) => (year >= 2026 ? 0.005 : 0)
const medicalFloor = 0.075
export const medical = new Set(['medical', 'dentist'])

export function estimate(year: number, facts: TaxFacts, settings: Settings) {
  const gross = (settings.grossSalary ?? 0) / 100
  const age = settings.birthYear === null ? 40 : year - settings.birthYear
  const contributions = Math.min(gross * settings.retirementContributionRate, retirementContributionLimit(year, age, 0))
  const spent = (keep: (id: string) => boolean) => facts.deductibleSpending.filter((d) => keep(d.category.id)).reduce((t, d) => t + d.total, 0) / 100
  const base = {
    year, filingStatus: settings.filingStatus, wages: [gross], pretaxContributions: contributions, interest: facts.interest / 100, otherIncome: 0,
    shortTermGains: facts.realizedShortTerm / 100, longTermGains: facts.realizedLongTerm / 100, qualifiedDividends: facts.dividends / 100, socialSecurityBenefits: 0, stateRate: settings.stateTaxRate, inflation: 0
  }
  const plain = estimateTax({ ...base, itemizedDeductions: 0 })
  const items = {
    mortgage: facts.mortgageInterest / 100,
    state: Math.min(stateTaxCap(year, plain.adjustedGrossIncome), plain.stateTax),
    giving: Math.max(0, spent((id) => !medical.has(id)) - plain.adjustedGrossIncome * givingFloor(year)),
    medical: Math.max(0, spent((id) => medical.has(id)) - plain.adjustedGrossIncome * medicalFloor)
  }
  const itemized = items.mortgage + items.state + items.giving + items.medical
  return { gross, contributions, items, itemized, medicalSpent: spent((id) => medical.has(id)), tax: itemized > plain.deduction.amount ? estimateTax({ ...base, itemizedDeductions: itemized }) : plain }
}
