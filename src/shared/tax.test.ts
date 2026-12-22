import { describe, expect, test } from 'vitest'
import { estimateTax, retirementContributionLimit, type TaxInput } from './tax'

const nothing: TaxInput = {
  year: 2026, filingStatus: 'single', wages: [], pretaxContributions: 0, interest: 0, otherIncome: 0, shortTermGains: 0, longTermGains: 0,
  qualifiedDividends: 0, socialSecurityBenefits: 0, itemizedDeductions: 0, stateRate: 0, inflation: 0.025
}
const tax = (input: Partial<TaxInput>) => estimateTax({ ...nothing, ...input })

describe('income tax', () => {
  // The IRS tables print the tax owed where the top bracket starts, which checks every step below it.
  test.each([
    [2026, 'single', 640_600, 16_100, 192_979.25], [2026, 'married', 768_700, 32_200, 206_583.5], [2026, 'head', 640_600, 24_150, 191_171],
    [2027, 'single', 661_375, 16_600, 199_237.75], [2027, 'married', 793_650, 33_200, 213_290.5], [2027, 'head', 661_350, 24_925, 197_360]
  ] as const)('%i %s matches the amount printed in the IRS table', (year, filingStatus, taxable, deduction, owed) => {
    expect(tax({ year, filingStatus, otherIncome: taxable + deduction }).ordinaryTax).toBeCloseTo(owed, 2)
  })

  test('an $80,000 salary in 2026, single, 5% state', () => {
    // 80,000 - 16,100 = 63,900. 1,240 + 4,560 + 22% of 13,500 = 8,770. Payroll 7.65% = 6,120. State 5% of 63,900 = 3,195.
    const t = tax({ wages: [80_000], stateRate: 0.05 })
    expect(t.ordinaryTax).toBeCloseTo(8_770, 2)
    expect(t.payrollTax).toBeCloseTo(6_120, 2)
    expect(t.stateTax).toBeCloseTo(3_195, 2)
    expect(t.total).toBeCloseTo(18_085, 2)
    expect(t.marginalRate).toBe(0.22)
    expect(t.brackets.slice(0, 4).map((b) => b.income)).toEqual([12_400, 38_000, 13_500, 0])
  })

  test('a couple with two salaries, a 401(k), interest and gains in 2027', () => {
    // Taxable 296,300, of which 40,000 is gains. 37,098 + 24% of 38,050 = 46,230.
    // Gains 15% of 40,000 = 6,000, plus 3.8% of 45,000 = 1,710.
    // Payroll 11,922.60 + 3,625 + 4,590, plus 0.9% of 60,000 = 540.
    const t = tax({ year: 2027, filingStatus: 'married', wages: [250_000, 60_000], pretaxContributions: 25_500, interest: 5_000, longTermGains: 40_000 })
    expect(t.adjustedGrossIncome).toBe(329_500)
    expect(t.ordinaryTax).toBeCloseTo(46_230, 2)
    expect(t.capitalGainsTax).toBeCloseTo(7_710, 2)
    expect(t.payrollTax).toBeCloseTo(20_677.6, 2)
  })

  test('itemized deductions count only when they beat the standard one', () => {
    expect(tax({ wages: [90_000], itemizedDeductions: 10_000 }).deduction).toEqual({ type: 'standard', amount: 16_100 })
    expect(tax({ wages: [90_000], itemizedDeductions: 20_000 }).deduction).toEqual({ type: 'itemized', amount: 20_000 })
  })

  test('years after 2027 grow the 2027 table', () => {
    expect(tax({ year: 2029, wages: [50_000], inflation: 0.1 }).deduction.amount).toBeCloseTo(16_600 * 1.21, 6)
  })

  test('no income owes nothing', () => {
    expect(tax({})).toMatchObject({ total: 0, effectiveRate: 0, marginalRate: 0 })
  })
})

describe('long term gains', () => {
  test('stack on top of ordinary income across the 0% and 15% rates', () => {
    // Ordinary 10,000. The 0% rate reaches 49,450, so 39,450 is free and 20,550 is taxed at 15%.
    const t = tax({ otherIncome: 26_100, longTermGains: 60_000 })
    expect(t.ordinaryTax).toBeCloseTo(1_000, 2)
    expect(t.capitalGainsTax).toBeCloseTo(3_082.5, 2)
  })

  test('reach the 20% rate and the net investment income tax', () => {
    // Ordinary 500,000: 58,448 + 35% of 243,775. Gains: 45,500 at 15%, 54,500 at 20%, 3.8% of 100,000.
    const t = tax({ otherIncome: 516_100, longTermGains: 100_000 })
    expect(t.ordinaryTax).toBeCloseTo(143_769.25, 2)
    expect(t.capitalGainsTax).toBeCloseTo(6_825 + 10_900 + 3_800, 2)
  })

  test('a loss lowers other income by at most $3,000', () => {
    expect(tax({ wages: [50_000], longTermGains: -20_000 }).adjustedGrossIncome).toBe(47_000)
    expect(tax({ wages: [50_000], shortTermGains: 5_000, longTermGains: -4_000 }).adjustedGrossIncome).toBe(51_000)
  })
})

describe('Social Security benefits', () => {
  test('are not taxed below the base amount', () => {
    expect(tax({ socialSecurityBenefits: 20_000, otherIncome: 10_000 }).adjustedGrossIncome).toBe(10_000)
  })
  test('are partly taxed above it', () => {
    // 30,000 + 15,000 - 25,000 = 20,000 over. 4,500 + 85% of 11,000 = 13,850.
    expect(tax({ socialSecurityBenefits: 30_000, otherIncome: 30_000 }).adjustedGrossIncome).toBeCloseTo(43_850, 6)
  })
  test('are taxed on at most 85%', () => {
    expect(tax({ socialSecurityBenefits: 30_000, otherIncome: 200_000 }).adjustedGrossIncome).toBeCloseTo(225_500, 6)
  })
})

test('401(k) limits include the catch-up amounts', () => {
  expect(retirementContributionLimit(2027, 40, 0.03)).toBe(25_500)
  expect(retirementContributionLimit(2027, 50, 0.03)).toBe(34_000)
  expect(retirementContributionLimit(2027, 61, 0.03)).toBe(37_250)
  expect(retirementContributionLimit(2027, 64, 0.03)).toBe(34_000)
  expect(retirementContributionLimit(2028, 40, 0.1)).toBeCloseTo(28_050, 6)
})
