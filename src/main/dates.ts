import type { BudgetPeriod, IsoDate, IsoMonth } from '@shared/types'

const DAY = 86_400_000

export const toDays = (date: IsoDate): number => Date.parse(`${date}T00:00:00Z`) / DAY
export const fromDays = (days: number): IsoDate => new Date(days * DAY).toISOString().slice(0, 10)
export const addDays = (date: IsoDate, count: number): IsoDate => fromDays(toDays(date) + count)
export const daysBetween = (from: IsoDate, to: IsoDate): number => toDays(to) - toDays(from)
/** 0 is Sunday. */
export const weekday = (date: IsoDate): number => (toDays(date) + 4) % 7
export const dayOfMonth = (date: IsoDate): number => Number(date.slice(8, 10))
export const monthOf = (date: IsoDate): IsoMonth => date.slice(0, 7)

export function daysInMonth(month: IsoMonth): number {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
}

export function addMonthsTo(month: IsoMonth, count: number): IsoMonth {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

/** Short months use their last day. */
export function dateIn(month: IsoMonth, day: number): IsoDate {
  return `${month}-${String(Math.min(day, daysInMonth(month))).padStart(2, '0')}`
}

export const addMonths = (date: IsoDate, count: number, day = dayOfMonth(date)): IsoDate => dateIn(addMonthsTo(monthOf(date), count), day)

export function localToday(now = new Date()): IsoDate {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export function periodStart(period: BudgetPeriod, date: IsoDate): IsoDate {
  return period === 'month' ? `${monthOf(date)}-01` : addDays(date, -weekday(date))
}
export function shiftPeriod(period: BudgetPeriod, start: IsoDate, count: number): IsoDate {
  return period === 'month' ? addMonths(start, count) : addDays(start, count * 7)
}
export const periodEnd = (period: BudgetPeriod, start: IsoDate): IsoDate => addDays(shiftPeriod(period, start, 1), -1)
