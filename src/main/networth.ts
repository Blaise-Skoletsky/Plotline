import type { AccountKind, Cents, IsoDate, NetWorthPoint } from '@shared/types'
import { addDays, daysBetween, toDays, fromDays } from './dates'
import type { Database } from './db'

/**
 * Daily balances for each account. A snapshot is a balance we saw. Days without one are estimated:
 *
 * - Cash and credit, before the first snapshot: undo the posted transactions made after the day.
 *   After it: add the posted transactions since the last snapshot. Exact when the bank sent every transaction.
 * - Investments, before the first snapshot: today's share counts with later trades undone, times the closest
 *   earlier price on file. With one price on file the value is flat between trades. Cash inside the account is
 *   also rolled back, but only when the account lists its deposits. Otherwise purchases count as new money.
 *   When undoing the trades would leave fewer than zero shares, the list has holes, so today's share counts are used instead.
 *   When the prices on file do not add up to the first balance seen, the whole estimate is scaled to meet it.
 * - Investments, between snapshots: a straight line.
 * - Loans, property and the rest: the last balance seen, or the first one for earlier days.
 */
interface AccountRow { id: string; kind: AccountKind; balance: Cents; bankLinked: number }

const sum = (values: Iterable<number>): number => {
  let total = 0
  for (const value of values) total += value
  return total
}

/** The first day with anything to show. Trades count for two years back, which is as far as banks send them. */
export function historyStart(db: Database, today: IsoDate): IsoDate {
  const { first } = db.get<{ first: IsoDate | null }>(`
    SELECT MIN(d) AS first FROM (
      SELECT MIN(date) AS d FROM transactions UNION ALL SELECT MIN(date) FROM snapshots UNION ALL SELECT MIN(date) FROM activity WHERE date >= ?)`, addDays(today, -730))!
  return first && first < today ? first : today
}

/** Balance at the end of each day from `from` to `today`, by account id. */
export function dailyBalances(db: Database, from: IsoDate, today: IsoDate, where: 'visible' | 'all' | { kind: AccountKind } = 'visible'): Map<string, Float64Array> {
  const accounts = db.all<AccountRow>('SELECT id, kind, balance, connection_id IS NOT NULL AS bankLinked, hidden FROM accounts')
    .filter((a) => where === 'all' || (!(a as AccountRow & { hidden: number }).hidden && (where === 'visible' || a.kind === where.kind)))
  const days = daysBetween(from, today) + 1
  const first = toDays(from)
  const result = new Map<string, Float64Array>()
  for (const account of accounts) {
    const seen = db.all<{ date: IsoDate; balance: number }>('SELECT date, balance FROM snapshots WHERE account_id = ? AND date <= ? ORDER BY date', account.id, today)
      .map((s) => ({ day: toDays(s.date) - first, balance: s.balance }))
    if (seen.at(-1)?.day !== days - 1) seen.push({ day: days - 1, balance: account.balance })
    result.set(account.id,
      account.kind === 'cash' || account.kind === 'credit' ? rolledBack(db, account, seen, days, first)
        : account.kind === 'investment' ? invested(db, account, seen, days, first)
          : carried(seen, days))
  }
  return result
}

type Seen = { day: number; balance: number }[]

function rolledBack(db: Database, account: AccountRow, seen: Seen, days: number, first: number): Float64Array {
  const start = seen[0]!
  // The first balance seen can be older than the window, and everything since then counts toward the window's first day.
  const since = fromDays(first + Math.min(start.day, 0))
  // A transaction typed into a bank-linked account never moved the bank's balance.
  const moves = new Map<number, number>()
  for (const t of db.all<{ date: IsoDate; total: number }>(`
    SELECT date, SUM(amount) AS total FROM transactions
    WHERE account_id = ? AND date > ? AND pending = 0 AND split_parent_id IS NULL AND (bank_id IS NOT NULL OR ? = 0) GROUP BY date`, account.id, since, account.bankLinked)) moves.set(toDays(t.date) - first, t.total)
  const balances = new Float64Array(days)
  let balance = start.balance
  for (let day = Math.min(start.day, days - 1); day >= 0; day--) {
    balances[day] = balance
    balance -= moves.get(day) ?? 0
  }
  const known = new Map(seen.map((s) => [s.day, s.balance]))
  balance = start.balance
  for (let day = start.day + 1; day < days; day++) {
    balance = known.get(day) ?? balance + (moves.get(day) ?? 0)
    if (day >= 0) balances[day] = balance
  }
  return balances
}

function carried(seen: Seen, days: number): Float64Array {
  const balances = new Float64Array(days)
  let index = 0
  for (let day = 0; day < days; day++) {
    while (index + 1 < seen.length && seen[index + 1]!.day <= day) index++
    balances[day] = seen[index]!.balance
  }
  return balances
}

function invested(db: Database, account: AccountRow, seen: Seen, days: number, first: number): Float64Array {
  const balances = new Float64Array(days)
  const start = seen[0]!
  let index = 0
  for (let day = Math.max(start.day, 0); day < days; day++) {
    while (index + 1 < seen.length && seen[index + 1]!.day <= day) index++
    const a = seen[index]!
    const b = seen[index + 1]
    balances[day] = b ? Math.round(a.balance + (b.balance - a.balance) * (day - a.day) / (b.day - a.day)) : a.balance
  }
  if (start.day <= 0) return balances

  const holdings = db.all<{ securityId: string; quantity: number; price: number; value: number; assetClass: string }>(`
    SELECT h.security_id AS securityId, h.quantity, h.price, h.value, s.asset_class AS assetClass
    FROM holdings h JOIN securities s ON s.id = h.security_id WHERE h.account_id = ?`, account.id)
  const activity = db.all<Activity>(
    'SELECT security_id AS securityId, date, type, quantity, amount FROM activity WHERE account_id = ? ORDER BY date DESC', account.id)
  const cashIds = new Set(holdings.filter((h) => h.assetClass === 'cash').map((h) => h.securityId))
  const shares = new Map(holdings.filter((h) => !cashIds.has(h.securityId)).map((h) => [h.securityId, h.quantity]))
  for (const a of activity) if (a.securityId && a.quantity && !cashIds.has(a.securityId) && !shares.has(a.securityId)) shares.set(a.securityId, 0)
  const complete = activityExplains(shares, activity)
  const listsDeposits = complete && activity.some((a) => a.type === 'transfer' && a.amount > 0)
  let cash = account.balance - sum(holdings.filter((h) => !cashIds.has(h.securityId)).map((h) => h.value))
  const prices = new Map([...shares.keys()].map((id) => [id, priceLine(db, id, start.day, first, holdings.find((h) => h.securityId === id)?.price ?? 0)]))

  const undo = (a: Activity): void => {
    if (complete && a.securityId && shares.has(a.securityId)) shares.set(a.securityId, shares.get(a.securityId)! - a.quantity)
    if (listsDeposits) cash -= a.amount
  }
  let next = 0
  let scale = 1
  for (let day = start.day; day >= 0; day--) {
    while (next < activity.length && toDays(activity[next]!.date) - first > day) undo(activity[next++]!)
    let value = Math.max(cash, 0)
    for (const [id, quantity] of shares) if (quantity > 1e-9) value += Math.round(quantity * prices.get(id)![day]! * 100)
    if (day === start.day) scale = value > 0 && start.balance > 0 ? start.balance / value : 1
    else balances[day] = Math.round(value * scale)
  }
  return balances
}

interface Activity { securityId: string | null; date: IsoDate; type: string; quantity: number; amount: number }

function activityExplains(held: Map<string, number>, activity: Activity[]): boolean {
  const left = new Map(held)
  for (const { securityId, quantity } of activity) if (securityId && left.has(securityId)) left.set(securityId, left.get(securityId)! - quantity)
  return [...left.values()].every((quantity) => quantity > -0.01)
}

/** One price per day: the latest on or before it, or the first on file for earlier days. */
function priceLine(db: Database, securityId: string, last: number, first: number, fallback: number): Float64Array {
  const rows = db.all<{ date: IsoDate; price: number }>('SELECT date, price FROM prices WHERE security_id = ? ORDER BY date', securityId)
  const line = new Float64Array(last + 1)
  let index = -1
  for (let day = 0; day <= last; day++) {
    while (index + 1 < rows.length && toDays(rows[index + 1]!.date) - first <= day) index++
    line[day] = rows[Math.max(index, 0)]?.price ?? fallback
  }
  return line
}

export function getNetWorth(db: Database, from: IsoDate, today: IsoDate): NetWorthPoint[] {
  const start = [from, historyStart(db, today)].sort()[1]!
  const begin = start > today ? today : start
  const lines = [...dailyBalances(db, begin, today).values()]
  return Array.from({ length: daysBetween(begin, today) + 1 }, (_, day) => {
    let assets = 0
    let debts = 0
    for (const line of lines) {
      const balance = line[day]!
      if (balance >= 0) assets += balance
      else debts += balance
    }
    return { date: fromDays(toDays(begin) + day), assets, debts, net: assets + debts }
  })
}

export function weeklyTrends(db: Database, today: IsoDate, weeks: number): Map<string, Cents[]> {
  const lines = dailyBalances(db, addDays(today, -7 * (weeks - 1)), today, 'all')
  return new Map([...lines].map(([id, line]) => [id, Array.from({ length: weeks }, (_, week) => line[week * 7]!)]))
}

export function takeSnapshots(db: Database, accountIds: string[], today: IsoDate): void {
  for (const id of accountIds) {
    db.run('INSERT INTO snapshots (account_id, date, balance) SELECT id, ?, balance FROM accounts WHERE id = ? ON CONFLICT (account_id, date) DO UPDATE SET balance = excluded.balance', today, id)
  }
}
