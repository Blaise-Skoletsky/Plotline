import type { Cents, Counted, IsoDate, Report, ReportInput, ReportRow, ReportSide } from '@shared/types'
import { listCategories } from './budgets'
import { addMonthsTo, monthOf } from './dates'
import type { Database } from './db'
import { csvFile, csvText, FROM, where } from './transactions'

const NAMES = { category: 'Category', group: 'Group', merchant: 'Merchant' }

/**
 * One pass over the same rows and filter Transactions uses, so a report and the list it opens cannot disagree.
 * Refunds lower the total of the category or merchant they belong to.
 */
export function getReport(db: Database, input: ReportInput, today: IsoDate): Report {
  const { by, span, before, buckets, filter } = input
  const categories = new Map(listCategories(db).map((c) => [c.id, c]))
  const byMerchant = by === 'merchant'
  const keyOf = (row: { categoryId: string; merchant: string }): string => byMerchant ? row.merchant : by === 'group' ? categories.get(row.categoryId)!.group : row.categoryId
  const read = (range: { from: IsoDate; to: IsoDate }, only: ReportInput['filter']) => {
    const { sql, params } = where({ ...only, from: range.from, to: range.to })
    return db.all<{ date: IsoDate; categoryId: string; merchant: string; amount: Cents; count: number }>(`
      SELECT t.date, t.category_id AS categoryId, ${byMerchant ? 't.merchant' : "''"} AS merchant, SUM(t.amount) AS amount, COUNT(*) AS count
      ${FROM} ${sql} AND t.excluded = 0 AND c.kind <> 'transfer' GROUP BY t.date, t.category_id${byMerchant ? ', t.merchant' : ''}`, ...params)
  }

  const sides = { income: new Map<string, ReportRow>(), expense: new Map<string, ReportRow>() }
  const side = { income: { total: 0, before: 0, usual: {} as Record<string, Cents> }, expense: { total: 0, before: 0, usual: {} as Record<string, Cents> } }
  const place = (row: { categoryId: string; amount: Cents }) => {
    const kind = categories.get(row.categoryId)!.kind === 'income' ? 'income' as const : 'expense' as const
    return { kind, amount: kind === 'income' ? row.amount : -row.amount }
  }

  for (const row of read(span, filter)) {
    const { kind, amount } = place(row), id = keyOf(row)
    let line = sides[kind].get(id)
    if (!line) {
      const category = by === 'category' ? categories.get(id) : undefined
      line = { id, name: category?.name ?? id, emoji: category?.emoji ?? null, categoryIds: [], total: 0, count: 0, before: 0, parts: buckets.map(() => 0) }
      sides[kind].set(id, line)
    }
    if (!line.categoryIds.includes(row.categoryId)) line.categoryIds.push(row.categoryId)
    const bucket = buckets.findIndex((b) => row.date >= b.from && row.date <= b.to)
    if (bucket >= 0) line.parts[bucket]! += amount
    line.total += amount
    line.count += row.count
    side[kind].total += amount
  }
  for (const row of read(before, filter)) {
    const { kind, amount } = place(row), line = sides[kind].get(keyOf(row))
    side[kind].before += amount
    if (line) line.before += amount
  }
  for (const row of read({ from: `${addMonthsTo(monthOf(today), -11)}-01`, to: today }, {})) {
    const { kind, amount } = place(row), id = keyOf(row)
    side[kind].usual[id] = (side[kind].usual[id] ?? 0) + amount
  }

  const count = (counted: Counted): number => {
    const { sql, params } = where({ ...filter, from: span.from, to: span.to, counted })
    return db.get<{ n: number }>(`SELECT COUNT(*) AS n ${FROM} ${sql}`, ...params)!.n
  }
  // An account the owner filters by is shown even when it is hidden, so then nothing is held back for being in one.
  const hidden = filter.accountIds ? [] : db.all<{ id: string }>('SELECT id FROM accounts WHERE hidden = 1').map((a) => a.id)
  const inHidden = where({ ...filter, from: span.from, to: span.to, accountIds: hidden })
  const finish = (kind: 'income' | 'expense'): ReportSide => ({ ...side[kind], rows: [...sides[kind].values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)) })
  return {
    asked: input, income: finish('income'), expense: finish('expense'),
    leftOut: { transfers: count('transfer'), excluded: count('excluded'), hiddenAccounts: hidden.length ? db.get<{ n: number }>(`SELECT COUNT(*) AS n ${FROM} ${inHidden.sql}`, ...inHidden.params)!.n : 0 }
  }
}

export function reportCsv(report: Report, kind: 'income' | 'expense'): string {
  const { asked: { by, span, before, buckets } } = report, side = report[kind]
  const amount = (cents: Cents): string => (cents / 100).toFixed(2)
  const share = (cents: Cents): string => side.total > 0 ? (cents / side.total).toFixed(4) : ''
  const line = (name: string, count: number, total: Cents, was: Cents, parts: Cents[]): string => [csvText(name), count, share(total), amount(total), amount(was), ...parts.map(amount)].join(',')
  const sum = (of: (row: ReportRow) => number): number => side.rows.reduce((s, r) => s + of(r), 0)
  return csvFile([
    [NAMES[by], 'Transactions', 'Share', span.name, before.name, ...buckets.map((b) => b.name)].map(csvText).join(','),
    ...side.rows.map((r) => line(r.name, r.count, r.total, r.before, r.parts)),
    line('Total', sum((r) => r.count), side.total, side.before, buckets.map((_, i) => sum((r) => r.parts[i] ?? 0)))
  ])
}
