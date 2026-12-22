import type { Cadence, Cents, IsoDate, Recurring } from '@shared/types'
import { EVERYDAY_CATEGORIES } from './categories'
import { addDays, addMonths, addMonthsTo, dateIn, dayOfMonth, daysBetween, monthOf } from './dates'
import type { Database } from './db'

export interface Charge {
  id: string
  accountId: string
  merchant: string
  date: IsoDate
  amount: Cents
  categoryId: string
}
export type Detected = Omit<Recurring, 'status'> & { transactionIds: string[] }

interface CadenceRule { days: number; slack: number; months: number; least: number; grace: number }
/** `least` is how many charges it takes to be sure. `grace` is how late one may be before it counts as stopped. */
const CADENCES: Record<Cadence, CadenceRule> = {
  weekly: { days: 7, slack: 2, months: 0, least: 4, grace: 6 },
  biweekly: { days: 14, slack: 3, months: 0, least: 3, grace: 8 },
  monthly: { days: 30.4, slack: 5, months: 1, least: 3, grace: 14 },
  quarterly: { days: 91.3, slack: 12, months: 3, least: 3, grace: 30 },
  yearly: { days: 365.25, slack: 16, months: 12, least: 2, grace: 45 }
}
const RECENT = 12
/** One missed or doubled-up charge in five is forgiven. */
const REGULAR_SHARE = 0.8

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle]! : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2)
}
const share = <T>(values: T[], test: (value: T, index: number) => boolean): number =>
  values.length ? values.filter(test).length / values.length : 0
const near = (a: number, b: number, tolerance: number): boolean => Math.abs(a - b) <= Math.max(Math.abs(b) * tolerance, 50)

export const merchantKey = (merchant: string): string => merchant.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const list = groups.get(key(item))
    if (list) list.push(item)
    else groups.set(key(item), [item])
  }
  return groups
}

function findCadence(charges: Charge[]): Cadence | null {
  const recent = charges.slice(-RECENT)
  const gaps = recent.slice(1).map((c, i) => daysBetween(recent[i]!.date, c.date))
  if (gaps.length === 0) return null
  const typicalGap = median(gaps)
  const cadence = (Object.keys(CADENCES) as Cadence[]).find((name) => Math.abs(typicalGap - CADENCES[name].days) <= CADENCES[name].slack)
  if (!cadence) return null
  const { days, slack, least } = CADENCES[cadence]
  if (charges.length < least) return null
  if (share(gaps, (gap) => Math.abs(gap - days) <= slack) < REGULAR_SHARE) return null

  // Compared with the charge before, so a price rise breaks one pair and not all of them.
  const steady = share(recent.slice(1), (c, i) => near(c.amount, recent[i]!.amount, 0.1)) >= 0.7
  // Two trips a year apart are not a yearly bill.
  if (cadence === 'yearly' && EVERYDAY_CATEGORIES.has(charges.at(-1)!.categoryId)) return null
  if (steady) return cadence
  if (cadence === 'weekly' || cadence === 'biweekly' || cadence === 'yearly' || EVERYDAY_CATEGORIES.has(charges.at(-1)!.categoryId)) return null
  // A variable bill, such as electricity: regular dates, with amounts in one range.
  const middle = Math.abs(median(recent.map((c) => c.amount)))
  return share(recent, (c) => Math.abs(c.amount) >= middle * 0.4 && Math.abs(c.amount) <= middle * 2.5) >= 0.9 ? cadence : null
}

function nextDate(charges: Charge[], cadence: Cadence): IsoDate {
  const last = charges.at(-1)!.date
  const { months, days } = CADENCES[cadence]
  if (months === 0) return addDays(last, days)
  // Weekends push a charge a day or two, so aim for the usual day of the month when the last one was close to it.
  const recentDays = charges.slice(-6).map((c) => dayOfMonth(c.date))
  const usual = [...new Set(recentDays)].map((day) => ({ day, seen: recentDays.filter((d) => d === day).length })).sort((a, b) => b.seen - a.seen || b.day - a.day)[0]!
  if (usual.seen > 1) {
    const aligned = [-1, 0, 1].map((shift) => dateIn(addMonthsTo(monthOf(last), shift), usual.day)).find((date) => Math.abs(daysBetween(date, last)) <= 5)
    if (aligned) return addMonths(aligned, months, usual.day)
  }
  return addMonths(last, months)
}

/** What the owner decided about one recurring item. */
export interface Choice { cadence: Cadence | null; byHand: boolean }

function describe(id: string, charges: Charge[], cadence: Cadence, today: IsoDate, byHand = false): Detected | null {
  const last = charges.at(-1)!
  let next = nextDate(charges, cadence)
  if (daysBetween(next, today) > CADENCES[cadence].grace) {
    if (!byHand) return null
    // The owner said it recurs, so expect the next one instead of calling it stopped.
    const { months, days } = CADENCES[cadence]
    for (let skipped = 1; next < today; skipped++) next = months ? addMonths(last.date, months * (skipped + 1)) : addDays(last.date, days * (skipped + 1))
  }
  const before = charges.slice(-4, -1).map((c) => c.amount)
  const usual = before.length ? median(before) : last.amount
  // Bills that vary every time have no usual price to compare with.
  const fixed = share(before, (amount) => Math.abs(amount - usual) <= Math.abs(usual) * 0.01) > 0.6
  const moved = Math.abs(last.amount - usual) > Math.abs(usual) * 0.05
  return {
    id, merchant: last.merchant, categoryId: last.categoryId, accountId: last.accountId, cadence,
    amount: median(charges.slice(fixed ? -3 : -6).map((c) => c.amount)),
    lastAmount: last.amount, lastDate: last.date, nextDate: next,
    priceChange: fixed && moved ? { from: usual, to: last.amount } : null,
    occurrences: charges.length, transactionIds: charges.map((c) => c.id)
  }
}

/** Splits one merchant's charges into runs of similar price, for two subscriptions billed by the same company. */
function byPrice(charges: Charge[]): Charge[][] {
  const runs: Charge[][] = []
  for (const charge of charges) {
    const run = runs.find((r) => near(charge.amount, r.at(-1)!.amount, 0.12))
    if (run) run.push(charge)
    else runs.push([charge])
  }
  return runs
}

/** At a shop visited often, a few similar totals always line up. Only a repeated price means a subscription there. */
const isChance = (run: Charge[]): boolean =>
  EVERYDAY_CATEGORIES.has(run.at(-1)!.categoryId) && share(run.slice(1), (c, i) => near(c.amount, run[i]!.amount, 0.01)) < 0.7

/** The id a merchant's charges get, unless one company bills several things. */
export const recurringId = (c: Pick<Charge, 'merchant' | 'accountId' | 'amount'>): string => `${merchantKey(c.merchant)}|${c.accountId}|${c.amount < 0 ? 'out' : 'in'}`

export function detectRecurring(charges: Charge[], today: IsoDate, choices: Map<string, Choice> = new Map()): Detected[] {
  const found: Detected[] = []
  const groups = groupBy(charges, recurringId)
  for (const [key, group] of groups) {
    const sorted = group.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0)
    const chosen = choices.get(key)
    const together = findCadence(sorted)
    // Only runs that repeat get an id, so a second one-off purchase cannot take the id of a subscription.
    const runs = together || chosen?.byHand ? [] : byPrice(sorted).filter((run) => run.length >= 3 && run.length < sorted.length && !isChance(run))
      .flatMap((run) => { const cadence = findCadence(run); return cadence ? [{ run, cadence }] : [] })
    const cadence = chosen?.cadence ?? together
    if (runs.length === 0 && cadence) {
      const item = describe(key, sorted, cadence, today, chosen?.byHand)
      if (item) found.push(item)
    }
    runs.forEach(({ run, cadence: detected }, index) => {
      const id = index === 0 ? key : `${key}|${Math.abs(run[0]!.amount)}`
      const item = describe(id, run, choices.get(id)?.cadence ?? detected, today)
      if (item) found.push(item)
    })
  }
  return found
}

/** Ids start with the merchant's name. When a whole merchant is renamed, what the owner decided about it moves to the new id. */
function followRenames(db: Database, charges: (Charge & { linkedTo: string | null })[]): void {
  const present = new Set(charges.map(recurringId))
  const moved = new Map<string, string>()
  for (const charge of charges) {
    if (!charge.linkedTo) continue
    const current = recurringId(charge)
    const [was, is] = [charge.linkedTo.split('|')[0]!, merchantKey(charge.merchant)]
    if (was !== is && !present.has(was + current.slice(is.length))) moved.set(charge.linkedTo, is + charge.linkedTo.slice(was.length))
  }
  for (const [from, to] of moved) db.run('UPDATE OR IGNORE recurring_choices SET id = ? WHERE id = ?', to, from)
}

/** Detects again from all transactions and stores the result. The owner's choices live in their own table. */
export function refreshRecurring(db: Database, today: IsoDate): void {
  const charges = db.all<Charge & { linkedTo: string | null }>(`
    SELECT id, account_id AS accountId, merchant, date, amount, category_id AS categoryId, recurring_id AS linkedTo
    FROM counted WHERE split_parent_id IS NULL AND amount <> 0`)
  followRenames(db, charges)
  const choices = db.all<{ id: string; cadence: Cadence | null; byHand: number }>('SELECT id, cadence, by_hand AS byHand FROM recurring_choices')
  const detected = detectRecurring(charges, today, new Map(choices.map((c) => [c.id, { cadence: c.cadence, byHand: c.byHand === 1 }])))
  const linked = new Map(detected.flatMap((d) => d.transactionIds.map((id) => [id, d.id] as const)))
  db.transaction(() => {
    db.run('DELETE FROM recurring')
    for (const { transactionIds: _, ...item } of detected) db.run('INSERT INTO recurring (id, body) VALUES (?, ?)', item.id, JSON.stringify(item))
    for (const row of db.all<{ id: string; recurringId: string | null }>('SELECT id, recurring_id AS recurringId FROM transactions')) {
      const next = linked.get(row.id) ?? null
      if (next !== row.recurringId) db.run('UPDATE transactions SET recurring_id = ? WHERE id = ?', next, row.id)
    }
  })
}

export function listRecurring(db: Database): Recurring[] {
  return db.all<{ body: string; status: Recurring['status'] | null }>('SELECT r.body, c.status FROM recurring r LEFT JOIN recurring_choices c ON c.id = r.id')
    .map((row) => ({ ...JSON.parse(row.body) as Omit<Recurring, 'status'>, status: row.status ?? 'detected' }))
    .sort((a, b) => a.nextDate < b.nextDate ? -1 : a.nextDate > b.nextDate ? 1 : a.merchant.localeCompare(b.merchant))
}

export function addRecurring(db: Database, transactionId: string, cadence: Cadence, today: IsoDate): void {
  const charge = db.get<Charge>('SELECT id, account_id AS accountId, merchant, date, amount, category_id AS categoryId FROM transactions WHERE id = ?', transactionId)
  if (!charge) throw new Error('That transaction no longer exists.')
  if (!db.get("SELECT 1 FROM counted WHERE merchant = ? AND account_id = ? AND split_parent_id IS NULL", charge.merchant, charge.accountId)) {
    throw new Error('Transfers, splits and excluded transactions cannot be recurring.')
  }
  db.transaction(() => {
    db.run(`INSERT INTO recurring_choices (id, status, cadence, by_hand) VALUES (?, 'confirmed', ?, 1)
      ON CONFLICT (id) DO UPDATE SET status = excluded.status, cadence = excluded.cadence, by_hand = 1`, recurringId(charge), cadence)
    refreshRecurring(db, today)
  })
}
