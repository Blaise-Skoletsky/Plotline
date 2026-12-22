import type { IsoDate } from '@shared/types'
import { addDays, addMonths, monthEnd, monthName, shortDate, shortMonth } from '../format'

export type Grain = 'month' | 'quarter' | 'year'
export interface Span { from: IsoDate; to: IsoDate }
export interface Period extends Span { name: string; short: string }

const monthsIn: Record<Grain, number> = { month: 1, quarter: 3, year: 12 }

const daysBetween = (from: IsoDate, to: IsoDate) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

function periodStarting(grain: Grain, from: IsoDate): Period {
  const to = monthEnd(addMonths(from, monthsIn[grain] - 1))
  const year = from.slice(0, 4)
  if (grain === 'year') return { from, to, name: year, short: year }
  if (grain === 'month') return { from, to, name: monthName(from), short: shortMonth(from) }
  const quarter = `Q${Math.ceil(Number(from.slice(5, 7)) / 3)}`
  return { from, to, name: `${quarter} ${year}`, short: `${quarter} ${year.slice(2)}` }
}

/** The last `count` periods, oldest first, ending with the one that holds `date`. */
export function lastPeriods(grain: Grain, date: IsoDate, count: number): Period[] {
  const size = monthsIn[grain]
  const month = Number(date.slice(5, 7)) - 1
  const start = addMonths(date, -(month % size))
  return Array.from({ length: count }, (_, i) => periodStarting(grain, addMonths(start, (i - count + 1) * size)))
}

const covers = (span: Span) => span.from.slice(0, 4) === span.to.slice(0, 4)
  ? `${shortDate(span.from)} to ${shortDate(span.to)}`
  : `${shortDate(span.from)}, ${span.from.slice(0, 4)} to ${shortDate(span.to)}, ${span.to.slice(0, 4)}`
export const spanName = (span: Span) =>
  span.from.endsWith('-01') && span.to === monthEnd(span.from) ? monthName(span.from) : covers(span)

/**
 * The span before this one. A span that is still running is compared with the same number of days,
 * so three weeks of December are never held against all of November.
 */
export function spanBefore(span: Span, today: IsoDate): Span {
  const wholeMonths = span.from.endsWith('-01') && (span.to === monthEnd(span.to) || span.to >= today)
  if (!wholeMonths) {
    const days = daysBetween(span.from, span.from <= today && today < span.to ? today : span.to)
    const to = addDays(span.from, -1)
    return { from: addDays(to, -days), to }
  }
  const months = (Number(span.to.slice(0, 4)) - Number(span.from.slice(0, 4))) * 12 + Number(span.to.slice(5, 7)) - Number(span.from.slice(5, 7)) + 1
  const from = addMonths(span.from, -months)
  const end = addDays(span.from, -1)
  if (span.to < today) return { from, to: end }
  const sameDay = addDays(addMonths(today, -months), Number(today.slice(8)) - 1)
  return { from, to: sameDay < monthEnd(addMonths(today, -months)) ? sameDay : monthEnd(addMonths(today, -months)) }
}

/** Axis text for a run of dates, empty where nothing should be written. Months sit on the first date they have, and January shows its year. */
export function timeLabels(dates: IsoDate[], most = 12): string[] {
  const first = dates[0], last = dates.at(-1)
  if (!first || !last) return []
  if (daysBetween(first, last) <= 100) {
    const step = Math.max(1, Math.ceil(dates.length / 7))
    return dates.map((d, i) => (i % step === 0 ? shortDate(d) : ''))
  }
  const step = [1, 2, 3, 6, 12, 24, 60].find((n) => daysBetween(first, last) / 30.4 / n <= most) ?? 120
  return dates.map((d, i) => {
    const before = dates[i - 1], month = Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1
    if ((before ? before.slice(0, 7) === d.slice(0, 7) : Number(d.slice(8)) > 7) || month % step) return ''
    return d.slice(5, 7) === '01' ? d.slice(0, 4) : shortMonth(d)
  })
}

/** Weeks for a short span, months up to two years, then quarters. */
export function bucketsOf(span: Span): Period[] {
  if (daysBetween(span.from, span.to) < 62) {
    const weeks: Period[] = []
    for (let from = span.from; from <= span.to; from = addDays(from, 7)) {
      const end = addDays(from, 6)
      const to = end < span.to ? end : span.to
      weeks.push({ from, to, name: covers({ from, to }), short: shortDate(from) })
    }
    return weeks
  }
  const grain: Grain = daysBetween(span.from, span.to) <= 740 ? 'month' : 'quarter'
  const buckets: Period[] = []
  let period = lastPeriods(grain, span.from, 1)[0]
  while (period && period.from <= span.to) {
    buckets.push({ ...period, from: period.from < span.from ? span.from : period.from, to: period.to > span.to ? span.to : period.to })
    period = periodStarting(grain, addDays(period.to, 1))
  }
  return buckets
}
