import type { BudgetLine, Cents } from './types'

const total = (values: Cents[]) => values.reduce((sum, v) => sum + v, 0)

/** The average as a suggested amount, rounded up so a steady bill never lands a few cents over. */
export const usual = (line: Pick<BudgetLine, 'average'>): Cents => Math.max(0, Math.ceil(line.average / 100) * 100)

/** What an income category is counted on for: the amount typed, else the usual amount, else what already arrived. */
export const expectedIncome = (line: BudgetLine): Cents => line.isSet ? line.budget : usual(line) || Math.max(0, line.actual)

/** Budgets can only hand out income, and income beyond what was expected counts once it arrives. Money carried over was income of an earlier period, so it is left out. */
export function allocation(view: { income: BudgetLine[]; expenses: BudgetLine[] }): { income: Cents; budgeted: Cents; left: Cents } {
  const income = total(view.income.map((l) => Math.max(expectedIncome(l), l.actual))), budgeted = total(view.expenses.map((l) => l.budget))
  return { income, budgeted, left: income - budgeted }
}

/** Expense lines whose usual amount still fits in `left`, in the order given. One that does not fit is passed over. */
export function fitting(lines: BudgetLine[], left: Cents): BudgetLine[] {
  return lines.filter((l) => {
    const more = usual(l) - l.budget
    if (more > left) return false
    left -= more
    return true
  })
}
