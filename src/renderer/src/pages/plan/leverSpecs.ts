import type { Assumptions } from '@shared/plan'

export type NumberKey = Exclude<keyof Assumptions, 'filingStatus'>
export interface LeverSpec { label: string; unit: 'dollars' | 'percent' | 'plain'; min: number; max: number; step: number; hint?: string }

export const levers: Record<NumberKey, LeverSpec> = {
  salary: { label: 'Salary', unit: 'dollars', min: 0, max: 300_000, step: 1_000 },
  salaryGrowth: { label: 'Raise each year', unit: 'percent', min: 0, max: 0.1, step: 0.0025 },
  pretaxRate: { label: 'Salary put in the 401(k)', unit: 'percent', min: 0, max: 0.3, step: 0.005, hint: 'Stops at the yearly IRS limit.' },
  employerMatchRate: { label: 'Employer match, up to', unit: 'percent', min: 0, max: 0.1, step: 0.005, hint: 'A share of salary, matched dollar for dollar.' },
  monthlySpending: { label: 'Living costs a month', unit: 'dollars', min: 0, max: 12_000, step: 50, hint: 'Everything except housing and debt payments.' },
  spendingGrowth: { label: 'Living costs rise', unit: 'percent', min: 0, max: 0.1, step: 0.0025 },
  monthlyRent: { label: 'Rent a month', unit: 'dollars', min: 0, max: 6_000, step: 25 },
  rentGrowth: { label: 'Rent rises', unit: 'percent', min: 0, max: 0.1, step: 0.0025 },
  retirementAge: { label: 'Retire at', unit: 'plain', min: 30, max: 80, step: 1 },
  investmentReturn: { label: 'Investments grow', unit: 'percent', min: 0, max: 0.12, step: 0.0025 },
  inflation: { label: 'Inflation', unit: 'percent', min: 0, max: 0.08, step: 0.0025 },
  investLeftover: { label: 'Leftover money invested', unit: 'percent', min: 0, max: 1, step: 0.05, hint: 'The rest stays as cash.' },
  endAge: { label: 'Plan until age', unit: 'plain', min: 70, max: 110, step: 1 },
  retirementSpendingShare: { label: 'Living costs once retired', unit: 'percent', min: 0.4, max: 1.5, step: 0.05, hint: 'As a share of what they would have been.' },
  stateTaxRate: { label: 'State income tax', unit: 'percent', min: 0, max: 0.14, step: 0.0025 },
  cashReturn: { label: 'Interest on cash', unit: 'percent', min: 0, max: 0.08, step: 0.0025 },
  investmentVolatility: { label: 'Market ups and downs', unit: 'percent', min: 0, max: 0.35, step: 0.01, hint: 'A US stock fund has been near 16%. It only affects simulated futures.' },
  rothPerYear: { label: 'Roth savings a year', unit: 'dollars', min: 0, max: 40_000, step: 250, hint: 'Paid from what is left after costs, while you work.' },
  emergencyMonths: { label: 'Emergency fund, in months', unit: 'plain', min: 0, max: 24, step: 1, hint: 'Filled before leftover money is invested.' }
}

export const mainLevers: { title: string; keys: NumberKey[] }[] = [
  { title: 'Work', keys: ['salary', 'salaryGrowth', 'retirementAge', 'pretaxRate', 'employerMatchRate'] },
  { title: 'Living', keys: ['monthlySpending', 'spendingGrowth', 'monthlyRent', 'rentGrowth'] },
  { title: 'Money', keys: ['investmentReturn', 'inflation', 'investLeftover'] }
]
export const moreLevers: NumberKey[] = ['endAge', 'retirementSpendingShare', 'rothPerYear', 'emergencyMonths', 'cashReturn', 'investmentVolatility', 'stateTaxRate']

export const filingStatuses = [
  { value: 'single', label: 'Single' }, { value: 'married', label: 'Married, filing together' }, { value: 'head', label: 'Head of household' }
] as const satisfies readonly { value: Assumptions['filingStatus']; label: string }[]
