/**
 * US federal, payroll and flat-rate state tax estimate. Dollars, not cents.
 *
 * Sources, read December 2026:
 * - 2026 brackets, gains thresholds, standard deduction: IRS Rev. Proc. 2025-32, sections 4.01, 4.03, 4.14
 *   https://www.irs.gov/pub/irs-drop/rp-25-32.pdf
 * - 2027 brackets, gains thresholds, standard deduction: IRS Rev. Proc. 2026-35, sections 3.01, 3.03, 3.15
 *   https://www.irs.gov/pub/irs-drop/rp-26-35.pdf
 * - Social Security wage base, $184,500 for 2026 and $192,300 for 2027: SSA notice, Federal Register 2026-21796
 * - Payroll rates: IRS Topic 751. Additional Medicare tax: Topic 560. Net investment income tax: Topic 559
 * - Taxable Social Security benefits: IRS Publication 915, worksheet 1
 * - 401(k) limits: IRS Notice 2026-66 and
 *   https://www.irs.gov/newsroom/401k-limit-increases-to-25500-for-2027-ira-limit-remains-7500
 *
 * Years after 2027 grow the 2027 table by `inflation`. Years before 2026 use the 2026 table.
 * The Social Security, additional Medicare and net investment income thresholds are fixed by law and never grow.
 */
import type { FilingStatus } from './types'

export interface TaxInput {
  year: number
  filingStatus: FilingStatus
  /** Gross pay before anything is taken out. For a couple, one entry per earner (payroll caps are per person). */
  wages: number[]
  /** Traditional 401(k) and similar, taken out before income tax but not before payroll tax. */
  pretaxContributions: number
  interest: number
  /** Traditional retirement withdrawals, taxable windfalls, side income without payroll tax. */
  otherIncome: number
  shortTermGains: number
  longTermGains: number
  qualifiedDividends: number
  socialSecurityBenefits: number
  itemizedDeductions: number
  stateRate: number
  /** Years after the last published table grow its brackets by this rate. */
  inflation: number
}

export interface TaxEstimate {
  adjustedGrossIncome: number
  deduction: { type: 'standard' | 'itemized'; amount: number }
  taxableIncome: number
  ordinaryTax: number
  /** Tax on long term gains and qualified dividends, plus the 3.8% net investment income tax. */
  capitalGainsTax: number
  /** Social Security and Medicare, including the additional 0.9%. */
  payrollTax: number
  stateTax: number
  total: number
  /** Federal rate on the next ordinary dollar. */
  marginalRate: number
  /** Total over gross income. */
  effectiveRate: number
  /** Ordinary income that falls in each bracket. `to` is null for the top one. */
  brackets: { rate: number; from: number; to: number | null; income: number }[]
}

const RATES = [0.1, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37] as const

interface StatusTable {
  /** Where each rate in RATES starts. */
  starts: number[]
  /** Top of the 0% and of the 15% rate on long term gains. */
  gains: [zero: number, fifteen: number]
  standardDeduction: number
}
interface PublishedYear {
  statuses: Record<FilingStatus, StatusTable>
  wageBase: number
  retirementLimit: { base: number; from50: number; from60to63: number }
}

const published: Record<2026 | 2027, PublishedYear> = {
  2026: {
    statuses: {
      single: { starts: [0, 12_400, 50_400, 105_700, 201_775, 256_225, 640_600], gains: [49_450, 545_500], standardDeduction: 16_100 },
      married: { starts: [0, 24_800, 100_800, 211_400, 403_550, 512_450, 768_700], gains: [98_900, 613_700], standardDeduction: 32_200 },
      head: { starts: [0, 17_700, 67_450, 105_700, 201_750, 256_200, 640_600], gains: [66_200, 579_600], standardDeduction: 24_150 }
    },
    wageBase: 184_500,
    retirementLimit: { base: 24_500, from50: 8_000, from60to63: 11_250 }
  },
  2027: {
    statuses: {
      single: { starts: [0, 12_800, 52_025, 109_125, 208_325, 264_550, 661_375], gains: [51_050, 563_200], standardDeduction: 16_600 },
      married: { starts: [0, 25_600, 104_050, 218_250, 416_650, 529_100, 793_650], gains: [102_100, 633_600], standardDeduction: 33_200 },
      head: { starts: [0, 18_250, 69_650, 109_100, 208_300, 264_550, 661_350], gains: [68_350, 598_400], standardDeduction: 24_925 }
    },
    wageBase: 192_300,
    retirementLimit: { base: 25_500, from50: 8_500, from60to63: 11_750 }
  }
}

/** Fixed by law, not adjusted for inflation. */
const EXTRA_TAX_THRESHOLD: Record<FilingStatus, number> = { single: 200_000, married: 250_000, head: 200_000 }
const BENEFIT_BASE: Record<FilingStatus, [base: number, second: number]> = { single: [25_000, 9_000], married: [32_000, 12_000], head: [25_000, 9_000] }
const CAPITAL_LOSS_LIMIT = 3_000

function publishedFor(year: number, inflation: number) {
  return year <= 2026 ? { table: published[2026], growth: 1 } : { table: published[2027], growth: (1 + inflation) ** (year - 2027) }
}

/** One year's numbers for one filing status. */
export interface TaxTable extends StatusTable { status: FilingStatus; wageBase: number }

export function taxTable(year: number, status: FilingStatus, inflation: number): TaxTable {
  const { table, growth } = publishedFor(year, inflation)
  const own = table.statuses[status]
  return { status, starts: own.starts.map((s) => s * growth), gains: [own.gains[0] * growth, own.gains[1] * growth], standardDeduction: own.standardDeduction * growth, wageBase: table.wageBase * growth }
}

/** The most one person may put in a 401(k), with the catch-up amounts from 50 and from 60 to 63. */
export function retirementContributionLimit(year: number, age: number, inflation: number): number {
  const { table, growth } = publishedFor(year, inflation)
  const { base, from50, from60to63 } = table.retirementLimit
  return (base + (age >= 60 && age <= 63 ? from60to63 : age >= 50 ? from50 : 0)) * growth
}

/** Publication 915, worksheet 1. */
function taxableBenefits(benefits: number, otherIncome: number, status: FilingStatus): number {
  if (benefits <= 0) return 0
  const [base, second] = BENEFIT_BASE[status]
  const over = otherIncome + benefits / 2 - base
  if (over <= 0) return 0
  return Math.min(Math.min(benefits / 2, Math.min(over, second) / 2) + Math.max(0, over - second) * 0.85, benefits * 0.85)
}

/** Long term losses use up short term gains and the reverse. What is left of a loss lowers other income by up to $3,000. */
function netGains(short: number, long: number): { short: number; long: number; loss: number } {
  if (short + long < 0) return { short: 0, long: 0, loss: Math.min(CAPITAL_LOSS_LIMIT, -short - long) }
  if (short < 0) return { short: 0, long: long + short, loss: 0 }
  if (long < 0) return { short: short + long, long: 0, loss: 0 }
  return { short, long, loss: 0 }
}

export type TaxAmounts = Omit<TaxInput, 'year' | 'filingStatus' | 'inflation'>
export type TaxParts = Omit<TaxEstimate, 'brackets' | 'marginalRate' | 'effectiveRate'> & { ordinaryTaxable: number }

/** The whole calculation without the parts only a screen needs. The planner calls this thousands of times. */
export function taxParts(table: TaxTable, input: TaxAmounts): TaxParts {
  let wages = 0, payrollTax = 0
  for (const wage of input.wages) {
    wages += wage
    payrollTax += Math.min(wage, table.wageBase) * 0.062 + wage * 0.0145
  }
  const threshold = EXTRA_TAX_THRESHOLD[table.status]
  payrollTax += Math.max(0, wages - threshold) * 0.009

  const gains = netGains(input.shortTermGains, input.longTermGains)
  const preferred = gains.long + input.qualifiedDividends
  const beforeBenefits = Math.max(0, wages - input.pretaxContributions + input.interest + input.otherIncome + gains.short + preferred - gains.loss)
  const benefits = taxableBenefits(input.socialSecurityBenefits, beforeBenefits, table.status)
  const adjustedGrossIncome = beforeBenefits + benefits

  const itemized = input.itemizedDeductions > table.standardDeduction
  const deduction = itemized ? input.itemizedDeductions : table.standardDeduction
  const taxableIncome = Math.max(0, adjustedGrossIncome - deduction)
  const gainsTaxable = Math.min(preferred, taxableIncome)
  const ordinaryTaxable = taxableIncome - gainsTaxable

  let ordinaryTax = 0
  for (let i = 0; i < RATES.length; i++) {
    const from = table.starts[i]!
    if (ordinaryTaxable <= from) break
    ordinaryTax += (Math.min(ordinaryTaxable, table.starts[i + 1] ?? Infinity) - from) * RATES[i]!
  }

  const [zeroTop, fifteenTop] = table.gains
  const atZero = Math.max(0, Math.min(taxableIncome, zeroTop) - ordinaryTaxable)
  const atFifteen = Math.max(0, Math.min(taxableIncome, fifteenTop) - Math.max(ordinaryTaxable, zeroTop))
  const atTwenty = gainsTaxable - atZero - atFifteen
  const investmentIncome = input.interest + gains.short + preferred
  const investmentIncomeTax = Math.max(0, Math.min(investmentIncome, adjustedGrossIncome - threshold)) * 0.038
  const capitalGainsTax = atFifteen * 0.15 + atTwenty * 0.2 + investmentIncomeTax

  const stateTax = Math.max(0, beforeBenefits - deduction) * input.stateRate
  return {
    adjustedGrossIncome, deduction: { type: itemized ? 'itemized' : 'standard', amount: deduction }, taxableIncome, ordinaryTaxable,
    ordinaryTax, capitalGainsTax, payrollTax, stateTax, total: ordinaryTax + capitalGainsTax + payrollTax + stateTax
  }
}

export function estimateTax(input: TaxInput): TaxEstimate {
  const table = taxTable(input.year, input.filingStatus, input.inflation)
  const { ordinaryTaxable, ...parts } = taxParts(table, input)
  const brackets = RATES.map((rate, i) => {
    const from = table.starts[i]!, to = table.starts[i + 1] ?? null
    return { rate, from, to, income: Math.max(0, Math.min(ordinaryTaxable, to ?? Infinity) - from) }
  })
  const next = brackets.findLast((b) => ordinaryTaxable >= b.from)!
  const gross = input.wages.reduce((sum, w) => sum + w, 0) + input.interest + input.otherIncome + Math.max(0, input.shortTermGains) + Math.max(0, input.longTermGains) + input.qualifiedDividends + input.socialSecurityBenefits
  return {
    ...parts, brackets,
    marginalRate: parts.adjustedGrossIncome < parts.deduction.amount ? 0 : next.rate,
    effectiveRate: gross > 0 ? parts.total / gross : 0
  }
}
