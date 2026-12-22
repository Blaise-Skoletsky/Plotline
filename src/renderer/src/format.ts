import type { Cents, IsoDate, IsoMonth } from '@shared/types'

const whole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const exact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const compact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 })

/** Dollars in, for the planner and chart axes. */
export const dollars = (value: number) => whole.format(Math.round(value) || 0)
export const shortDollars = (value: number) => (Math.abs(value) < 1000 ? whole.format(value || 0) : compact.format(value))

/** Cents in. */
export const money = (cents: Cents) => whole.format(Math.round(cents / 100) || 0)
export const moneyExact = (cents: Cents) => exact.format(cents / 100)
export const signedMoney = (cents: Cents) => (cents > 0 ? '+' : '') + moneyExact(cents)

export const percent = (fraction: number, digits = 1) => `${(fraction * 100).toFixed(digits)}%`

const parse = (date: IsoDate) => new Date(`${date.length === 7 ? `${date}-01` : date}T12:00:00`)
export const toIso = (date: Date): IsoDate =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
export const today = (): IsoDate => toIso(new Date())
export const addDays = (date: IsoDate, days: number): IsoDate => { const d = parse(date); d.setDate(d.getDate() + days); return toIso(d) }
export const addMonths = (date: IsoDate, months: number): IsoDate => { const d = parse(date); d.setDate(1); d.setMonth(d.getMonth() + months); return toIso(d) }
export const monthStart = (date: IsoDate): IsoDate => `${date.slice(0, 7)}-01`
export const monthEnd = (date: IsoDate): IsoDate => addDays(addMonths(monthStart(date), 1), -1)

const format = (options: Intl.DateTimeFormatOptions) => { const f = new Intl.DateTimeFormat('en-US', options); return (date: IsoDate | IsoMonth) => f.format(parse(date)) }
export const shortDate = format({ month: 'short', day: 'numeric' })
export const longDate = format({ weekday: 'long', month: 'long', day: 'numeric' })
export const fullDate = format({ month: 'short', day: 'numeric', year: 'numeric' })
export const monthName = format({ month: 'long', year: 'numeric' })
export const shortMonth = format({ month: 'short' })
