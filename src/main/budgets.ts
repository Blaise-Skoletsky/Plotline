import type { ApiInput, BudgetLine, BudgetPeriod, BudgetView, Category, IsoDate } from '@shared/types'
import { allocation } from '@shared/budget'
import { daysBetween, periodEnd, periodStart, shiftPeriod } from './dates'
import type { Database } from './db'

const AVERAGE_PERIODS = 6

export function listCategories(db: Database): Category[] {
  return db.all<Omit<Category, 'builtin'> & { builtin: number }>('SELECT id, name, category_group AS "group", kind, emoji, builtin FROM categories ORDER BY position, name')
    .map((c) => ({ ...c, builtin: c.builtin === 1 }))
}

interface Setting { start: IsoDate; amount: number; rollsOver: number }

export function getBudget(db: Database, period: BudgetPeriod, date: IsoDate, today: IsoDate): BudgetView {
  const start = periodStart(period, date)
  const end = periodEnd(period, start)
  const currentStart = periodStart(period, today)
  // A future period has no history right before it, so its average ends with the last full one.
  const averageEnd = start < currentStart ? start : currentStart
  const averageStart = shiftPeriod(period, averageEnd, -AVERAGE_PERIODS)
  const { first } = db.get<{ first: IsoDate | null }>('SELECT MIN(date) AS first FROM transactions')!
  const fullPeriods = Array.from({ length: AVERAGE_PERIODS }, (_, i) => shiftPeriod(period, averageStart, i)).filter((p) => first !== null && p >= first)

  const settings = new Map<string, Setting[]>()
  for (const row of db.all<Setting & { categoryId: string }>('SELECT category_id AS categoryId, start, amount, rolls_over AS rollsOver FROM budgets WHERE period = ? AND start <= ? ORDER BY start', period, start)) {
    const list = settings.get(row.categoryId)
    if (list) list.push(row)
    else settings.set(row.categoryId, [row])
  }

  const earliest = [averageStart, ...[...settings.values()].filter((s) => s.some((x) => x.rollsOver)).map((s) => s[0]!.start)].sort()[0]!
  const activity = new Map<string, Map<IsoDate, number>>()
  for (const row of db.all<{ categoryId: string; kind: string; date: IsoDate; total: number }>(
    'SELECT category_id AS categoryId, category_kind AS kind, date, SUM(amount) AS total FROM counted WHERE date BETWEEN ? AND ? GROUP BY category_id, date', earliest, end)) {
    let periods = activity.get(row.categoryId)
    if (!periods) activity.set(row.categoryId, periods = new Map())
    const key = periodStart(period, row.date)
    periods.set(key, (periods.get(key) ?? 0) + (row.kind === 'income' ? row.total : -row.total))
  }

  const lines: BudgetLine[] = []
  for (const category of listCategories(db)) {
    if (category.kind === 'transfer') continue
    const steps = settings.get(category.id) ?? []
    const spent = activity.get(category.id)
    const actualIn = (p: IsoDate): number => spent?.get(p) ?? 0
    const now = steps.at(-1)
    let rollover = 0
    if (now?.rollsOver) {
      let step = 0
      for (let p = steps[0]!.start; p < start; p = shiftPeriod(period, p, 1)) {
        while (step + 1 < steps.length && steps[step + 1]!.start <= p) step++
        rollover = steps[step]!.rollsOver ? rollover + steps[step]!.amount - actualIn(p) : 0
      }
    }
    const budget = now?.amount ?? 0
    const average = fullPeriods.length ? Math.round(fullPeriods.reduce((sum, p) => sum + actualIn(p), 0) / fullPeriods.length) : 0
    // The usual amount alone keeps a line, for a bill that has not arrived yet.
    if (budget === 0 && !(now && category.kind === 'income') && rollover === 0 && average === 0 && !spent?.has(start)) continue
    lines.push({ category, budget, isSet: now !== undefined, actual: actualIn(start), rollover, rollsOver: now?.rollsOver === 1, average })
  }
  const daysLeft = today > end ? 0 : daysBetween(today > start ? today : start, end) + 1
  return {
    period, start, end, daysLeft,
    income: lines.filter((l) => l.category.kind === 'income'),
    expenses: lines.filter((l) => l.category.kind === 'expense')
  }
}

const dollars = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 ? 2 : 0 })

/** Takes effect from the current period. Earlier periods keep the amount they had. Expenses can't be raised past the income. */
export function setBudget(db: Database, input: ApiInput<'setBudget'>[0], today: IsoDate): void {
  if (!Number.isInteger(input.amount) || input.amount < 0) throw new Error('A budget must be zero or more.')
  const kind = db.get<{ kind: string }>('SELECT kind FROM categories WHERE id = ?', input.categoryId)?.kind
  if (!kind) throw new Error('That category no longer exists.')
  if (kind === 'transfer') throw new Error('Transfers are not income or spending, so they have no budget.')
  if (kind === 'expense') {
    const view = getBudget(db, input.period, today, today)
    const before = view.expenses.find((l) => l.category.id === input.categoryId)?.budget ?? 0
    const { income, left } = allocation(view)
    if (input.amount > before && input.amount - before > left) {
      throw new Error(income === 0 ? 'Set your income first, then budget from it.' : left <= 0 ? 'All of your income is budgeted. Lower another category first.' : `Your income leaves room for ${dollars(before + left)} here.`)
    }
  }
  db.run(`INSERT INTO budgets (category_id, period, start, amount, rolls_over) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (category_id, period, start) DO UPDATE SET amount = excluded.amount, rolls_over = excluded.rolls_over`,
  input.categoryId, input.period, periodStart(input.period, today), input.amount, Number(input.rollsOver))
}
