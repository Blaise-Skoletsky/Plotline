import type { Cadence, Category, Cents, IsoDate, Recurring } from '@shared/types'
import { addDays, addMonths, monthEnd } from '../format'

export const cadences: Record<Cadence, { name: string; perYear: number; step: (date: IsoDate, times: number) => IsoDate }> = {
  weekly: { name: 'Every week', perYear: 52, step: (d, n) => addDays(d, 7 * n) },
  biweekly: { name: 'Every 2 weeks', perYear: 26, step: (d, n) => addDays(d, 14 * n) },
  monthly: { name: 'Every month', perYear: 12, step: (d, n) => laterMonth(d, n) },
  quarterly: { name: 'Every 3 months', perYear: 4, step: (d, n) => laterMonth(d, 3 * n) },
  yearly: { name: 'Every year', perYear: 1, step: (d, n) => laterMonth(d, 12 * n) }
}
export const cadenceList = Object.keys(cadences) as Cadence[]

/** The same day in a later month, or that month's last day when it is shorter. */
function laterMonth(date: IsoDate, months: number): IsoDate {
  const first = addMonths(date, months), end = monthEnd(first), same = `${first.slice(0, 8)}${date.slice(8)}`
  return same < end ? same : end
}

export interface Expected { item: Recurring; date: IsoDate; late: boolean }

/** Every charge expected up to `to`, soonest first. One that should have arrived before `today` is late. */
export function expected(items: Recurring[], today: IsoDate, to: IsoDate): Expected[] {
  return items.filter((r) => r.status !== 'dismissed').flatMap((item) => {
    const found: Expected[] = []
    for (let n = 0, date = item.nextDate; date <= to && n < 400; date = cadences[item.cadence].step(item.nextDate, ++n)) {
      if (n === 0 || date >= today) found.push({ item, date, late: date < today })
    }
    return found
  }).sort((a, b) => a.date.localeCompare(b.date))
}

export type RecurringKind = 'bill' | 'subscription' | 'income'
const billGroups = new Set(['Housing', 'Bills and utilities', 'Financial', 'Children and education', 'Auto and transport', 'Health and wellness', 'Gifts and donations'])

/** Homes, cars, loans, health and giving are bills. Anything else that repeats is a subscription. */
export function kindOf(item: Recurring, category: Category | undefined): RecurringKind {
  if (item.amount > 0) return 'income'
  return category && billGroups.has(category.group) && category.id !== 'fitness' ? 'bill' : 'subscription'
}
/** After a price change the usual amount is out of date, so expect the new one. */
export const nextAmount = (item: Recurring): Cents => item.priceChange?.to ?? item.amount
export const perYear = (item: Recurring): Cents => nextAmount(item) * cadences[item.cadence].perYear
export const sumOf = (cents: Cents[]): Cents => cents.reduce((sum, c) => sum + c, 0)
