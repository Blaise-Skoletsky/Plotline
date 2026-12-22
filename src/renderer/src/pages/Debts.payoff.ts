import type { Cents } from '@shared/types'

export interface PlanDebt { id: string; name: string; balance: Cents; apr: number; minimum: Cents }

/** 'minimums' pays each debt its own minimum and never moves a finished debt's payment to the next one. */
export type Strategy = 'rate' | 'balance' | 'minimums'

export interface PayoffPlan {
  /** Total owed today, then after each month's payment. */
  balances: Cents[]
  interest: Cents
  /** Months until everything is paid, or null when the payments never finish it within the limit. */
  months: number | null
  paidOff: { id: string; name: string; month: number }[]
}

export const longestPlan = 600

export function planPayoff(debts: PlanDebt[], extra: Cents, strategy: Strategy, limit = longestPlan): PayoffPlan {
  const open = debts.filter((d) => d.balance > 0).map((d) => ({ ...d }))
  if (strategy === 'rate') open.sort((a, b) => b.apr - a.apr || a.balance - b.balance)
  if (strategy === 'balance') open.sort((a, b) => a.balance - b.balance || b.apr - a.apr)

  const owed = () => open.reduce((sum, d) => sum + d.balance, 0)
  const perMonth = open.reduce((sum, d) => sum + d.minimum, 0) + extra
  const balances = [owed()]
  const paidOff: PayoffPlan['paidOff'] = []
  let interest = 0

  for (let month = 1; month <= limit && owed() > 0; month++) {
    const before = new Set(open.filter((d) => d.balance > 0))
    let left = perMonth
    for (const debt of before) {
      const charge = Math.round((debt.balance * debt.apr) / 12)
      interest += charge
      const paid = Math.min(debt.balance + charge, debt.minimum)
      debt.balance += charge - paid
      left -= paid
    }
    if (strategy !== 'minimums') {
      for (const debt of before) {
        const paid = Math.min(debt.balance, left)
        debt.balance -= paid
        left -= paid
      }
    }
    for (const debt of before) if (debt.balance === 0) paidOff.push({ id: debt.id, name: debt.name, month })
    balances.push(owed())
  }
  return { balances, interest, months: owed() === 0 ? balances.length - 1 : null, paidOff }
}
