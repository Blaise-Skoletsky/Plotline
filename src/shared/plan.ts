/**
 * The life plan. A plan is a starting point, a set of assumptions, and dated life events.
 * A scenario is a what-if: the same plan with some assumptions changed and some events switched.
 * Money here is dollars, not cents. Rates are fractions: 0.07 = 7%.
 *
 * What the owner types is in today's dollars, for assumptions and events alike. An event's amounts rise with
 * inflation until the event happens, then by the event's own growth if it has one. Fixed payments, such as a
 * mortgage or a starting debt, never rise. Projection results are in the dollars of their own year;
 * multiply by `toToday` to get today's dollars.
 *
 * An event takes effect at the start of the year the owner is that age. An `endAge` is the first age without it,
 * and null means for life, except for investMore, where null means until retirement.
 */
import { z } from 'zod'

const id = z.string().min(1)
const rate = z.number().min(-1).max(10)
const money = z.number()
const age = z.number().int().min(0).max(120)

export const assumptionsSchema = z.object({
  retirementAge: age,
  endAge: age,
  filingStatus: z.enum(['single', 'married', 'head']),
  stateTaxRate: rate,
  inflation: rate,
  salary: money,
  salaryGrowth: rate,
  /** Everything except rent, home and debt payments. */
  monthlySpending: money,
  spendingGrowth: rate,
  monthlyRent: money,
  rentGrowth: rate,
  /** Living costs in retirement, as a share of what they would have been. */
  retirementSpendingShare: rate,
  /** Compound yearly return, the kind quoted as "7% a year over 30 years". */
  investmentReturn: rate,
  /** Yearly ups and downs of the market, used for the range of outcomes. */
  investmentVolatility: rate,
  cashReturn: rate,
  /** Share of salary put in a traditional 401(k). */
  pretaxRate: rate,
  /** The employer matches dollar for dollar up to this share of salary. */
  employerMatchRate: rate,
  /** Paid out of what is left after costs, only while working. Grows with inflation. */
  rothPerYear: money,
  /** Share of whatever is left at year end that gets invested. The rest stays as cash. */
  investLeftover: rate,
  /** Cash kept on hand before anything left over is invested, in months of spending. */
  emergencyMonths: z.number().min(0).max(60)
})
export type Assumptions = z.infer<typeof assumptionsSchema>

const base = { id, name: z.string(), age, enabled: z.boolean() }

export const planEventSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('buyHome'), price: money, downPayment: rate, closingCosts: rate, mortgageRate: rate, termYears: z.number().int().min(1).max(50), extraMonthly: money, propertyTax: rate, upkeep: rate, appreciation: rate, replacesRent: z.boolean(), sellAge: age.nullable() }),
  /** Clears a mortgage (by the buyHome event id) or a starting debt (by its id) in one payment. */
  z.object({ ...base, type: z.literal('payOffDebt'), targetId: id }),
  z.object({ ...base, type: z.literal('newSalary'), salary: money, growth: rate }),
  z.object({ ...base, type: z.literal('extraIncome'), perYear: money, growth: rate, endAge: age.nullable(), taxable: z.boolean() }),
  z.object({ ...base, type: z.literal('breakFromWork'), years: z.number().int().min(1).max(40) }),
  z.object({ ...base, type: z.literal('windfall'), amount: money, taxable: z.boolean(), investShare: rate }),
  /** Spend this much less on living and invest it. */
  z.object({ ...base, type: z.literal('investMore'), monthly: money, growth: rate, endAge: age.nullable() }),
  z.object({ ...base, type: z.literal('spendingChange'), monthly: money, growth: rate, endAge: age.nullable() }),
  z.object({ ...base, type: z.literal('oneTimeCost'), amount: money }),
  /** `untilAge` is the child's age. College starts when the child is 18. `age` may be in the past. */
  z.object({ ...base, type: z.literal('child'), monthly: money, untilAge: z.number().int().min(1).max(30), collegePerYear: money, collegeYears: z.number().int().min(0).max(8) }),
  /** `partnerRetireAge` is the owner's age when the partner stops working. */
  z.object({ ...base, type: z.literal('marry'), partnerSalary: money, partnerGrowth: rate, partnerMonthlySpending: money, partnerSavings: money, partnerRetireAge: age }),
  /** Prices are back where they were after `recoveryYears`. With 0, normal returns carry on from the lower level. */
  z.object({ ...base, type: z.literal('marketCrash'), drop: rate, recoveryYears: z.number().int().min(0).max(20) }),
  z.object({ ...base, type: z.literal('socialSecurity'), perYear: money })
])
export type PlanEvent = z.infer<typeof planEventSchema>
export type PlanEventType = PlanEvent['type']

const startDebtSchema = z.object({ id, name: z.string(), balance: money, rate, monthlyPayment: money })
export type StartDebt = z.infer<typeof startDebtSchema>

export const startSchema = z.object({
  cash: money,
  taxable: money,
  /** What was paid for the taxable investments, for working out gains tax. */
  taxableBasis: money,
  pretax: money,
  roth: money,
  /** Homes, cars and anything else owned now. Grows with inflation. */
  otherAssets: money,
  debts: z.array(startDebtSchema)
})
export type PlanStart = z.infer<typeof startSchema>

export const scenarioSchema = z.object({
  id,
  name: z.string(),
  shown: z.boolean(),
  changes: assumptionsSchema.partial(),
  /** Event id to on/off, only where it differs from the plan. */
  events: z.record(z.string(), z.boolean())
})
export type Scenario = z.infer<typeof scenarioSchema>

export const planSchema = z.object({
  id,
  name: z.string(),
  startYear: z.number().int(),
  startAge: age,
  /** The plan starts from today's account balances, and moves with them. `start` is what it used last. False once the owner types their own. */
  followsAccounts: z.boolean().default(true),
  start: startSchema,
  assumptions: assumptionsSchema,
  events: z.array(planEventSchema),
  scenarios: z.array(scenarioSchema)
})
export type Plan = z.infer<typeof planSchema>

/** Dollars per year unless named otherwise. */
export interface PlanSeed {
  start: PlanStart
  salary: number | null
  monthlySpending: number
  monthlyRent: number
  birthYear: number | null
  filingStatus: Assumptions['filingStatus']
  stateTaxRate: number
}

export interface PlanBalances { cash: number; taxable: number; pretax: number; roth: number; homes: number; other: number; mortgages: number; debts: number }

/**
 * One full year. Balances are at the end of it. Two sums hold to the cent:
 * - the budget: everything in `moneyIn`, plus `shortfall`, equals everything in `moneyOut`
 * - net worth: it moves by `change.earned - change.spent + investmentGrowth + change.assetGrowth`
 */
export interface PlanYear {
  year: number
  age: number
  /** Multiply by this to get today's dollars. */
  toToday: number
  balances: PlanBalances
  /** Homes bought in the plan. Equity is `value - owed`, and it is part of net worth. */
  homes: { id: string; value: number; owed: number }[]
  /** Sum of balances, with mortgages and debts stored as negatives. */
  netWorth: number
  moneyIn: { salary: number; partner: number; employerMatch: number; other: number; socialSecurity: number; windfalls: number; homeSales: number; withdrawals: number }
  moneyOut: { taxes: number; living: number; rent: number; home: number; debt: number; children: number; oneTime: number; saved: number }
  /** Growth of cash and investments, before tax. */
  investmentGrowth: number
  /** Costs that no account could cover. Above zero means the plan ran out of money. */
  shortfall: number
  /** Things the plan asked for that cash and taxable investments could not pay for, so they did not happen. */
  notAffordable: { id: string; name: string; short: number }[]
  /** Net worth moves by these. Moving money between accounts, borrowing and paying down a loan do not count. */
  change: { earned: number; spent: number; assetGrowth: number }
  detail: {
    /** Both salaries: `gross` less `pretax` and the tax that would be due on them alone. */
    paycheck: { gross: number; pretax: number; tax: number; takeHome: number }
    taxes: { income: number; gains: number; payroll: number; state: number; earlyWithdrawal: number }
    home: { interest: number; principal: number; propertyTax: number; upkeep: number; downPayment: number; buyingAndSelling: number }
    debt: { interest: number; principal: number }
    savedTo: { cash: number; taxable: number; pretax: number; employerMatch: number; roth: number }
    takenFrom: { cash: number; taxable: number; pretax: number; roth: number }
  }
  events: { id: string; name: string; type: PlanEventType }[]
}

export interface Projection {
  startNetWorth: number
  years: PlanYear[]
  summary: {
    netWorthAtRetirement: number
    netWorthAtEnd: number
    /** First age with a shortfall. */
    runsOutAt: number | null
    /** First age where 4% of cash and investments covers that year's living, housing, debt and child costs. */
    workOptionalAt: number | null
    lifetimeTaxes: number
    lifetimeInterest: number
  }
}

/** What differs from the plan in a simulated future. Anything left out goes as planned. */
export interface Uncertainty { markets: boolean; homes: boolean; pay: boolean; costs: boolean; jobLoss: boolean }

export interface Simulation {
  runs: number
  /** Share of runs that never ran out of money. */
  successRate: number
  /** Net worth percentiles per year. */
  years: { age: number; year: number; toToday: number; p10: number; p50: number; p90: number }[]
  /** Net worth per year in the first few runs, for drawing. */
  samples: number[][]
  /** The middle age at which money ran out, among the runs where it did. */
  runsOutAt: number | null
  /** Things some runs could not pay for, with the share of runs where they did not happen. */
  missed: { id: string; name: string; share: number }[]
}

export interface OutcomeRange {
  /** Net worth percentiles per year. */
  years: { age: number; p10: number; p50: number; p90: number }[]
  /** Share of runs that never ran out of money. */
  successRate: number
}
