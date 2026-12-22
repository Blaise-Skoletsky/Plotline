import { useState } from 'react'
import type { NetWorthPoint } from '@shared/types'
import { Segmented } from '@ui'
import { useApi } from '../data'
import { addDays, addMonths, fullDate, monthName, shortDate, today } from '../format'

export type Range = '1M' | '3M' | '6M' | '1Y' | 'all'
export const ranges: readonly { value: Range; label: string }[] = [{ value: '1M', label: '1M' }, { value: '3M', label: '3M' }, { value: '6M', label: '6M' }, { value: '1Y', label: '1Y' }, { value: 'all', label: 'All' }]
const months: Record<Exclude<Range, 'all'>, number> = { '1M': 1, '3M': 3, '6M': 6, '1Y': 12 }
export const overRange: Record<Range, string> = { '1M': 'in the past month', '3M': 'in the past 3 months', '6M': 'in the past 6 months', '1Y': 'in the past year', all: 'since your first balance' }

function startOf(range: Range) {
  if (range === 'all') return '1970-01-01'
  const day = Number(today().slice(8)), first = addMonths(today(), -months[range])
  const last = Number(addDays(addMonths(first, 1), -1).slice(8))
  return addDays(first, Math.min(day, last) - 1)
}

export function useNetWorth(initial: Range) {
  const [range, setRange] = useState<Range>(initial)
  const query = useApi('getNetWorth', { from: startOf(range) })
  const points: NetWorthPoint[] = query.data ?? []
  const first = points[0], last = points.at(-1)
  const span = first && last ? (Date.parse(last.date) - Date.parse(first.date)) / 86_400_000 : 0
  return {
    range, points, error: query.error, ready: query.data !== undefined,
    change: first && last ? last.net - first.net : 0,
    changeShare: first && last && first.net > 0 && last.net > 0 ? (last.net - first.net) / first.net : null,
    labels: points.map((p) => span > 400 ? monthName(p.date).replace(/(\w{3})\w*/, '$1') : shortDate(p.date)),
    titles: (i: number) => points[i] ? fullDate(points[i].date) : '',
    control: <Segmented label="Time range" value={range} options={ranges} onChange={setRange} />
  }
}
