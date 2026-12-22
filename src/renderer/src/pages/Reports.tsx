import './Reports.css'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { CashFlow, IsoDate } from '@shared/types'
import { Button, ColumnChart, Empty, ErrorNote, Legend, otherColor, Page, Panel, Segmented, seriesColors, Stat } from '@ui'
import { api, useApi } from '../data'
import { addMonths, dollars, monthEnd, monthStart, money, percent, today } from '../format'
import { useNav } from '../nav'
import { byOptions, change, flowRows, flowTotals, Named, SortHead, spanLink, type By, type FlowRow } from './CashFlow.parts'
import { bucketsOf, spanBefore, spanName, type Span } from './CashFlow.periods'
import { Sankey } from './Reports.Sankey'

type View = 'spending' | 'income' | 'flow'
const views = [{ value: 'spending', label: 'Spending' }, { value: 'income', label: 'Income' }, { value: 'flow', label: 'Money flow' }] as const

const ranges = {
  this: 'This month', last: 'Last month', three: 'Last 3 months', six: 'Last 6 months', twelve: 'Last 12 months', year: 'This year', before: 'Last year', custom: 'Choose dates'
} as const
type Range = keyof typeof ranges
const isRange = (value: string): value is Range => Object.hasOwn(ranges, value)

function spanFor(range: Exclude<Range, 'custom'>, now: IsoDate): Span {
  const year = Number(now.slice(0, 4))
  const since = (months: number) => ({ from: addMonths(now, 1 - months), to: now })
  if (range === 'last') return { from: addMonths(now, -1), to: monthEnd(addMonths(now, -1)) }
  if (range === 'before') return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` }
  if (range === 'year') return { from: `${year}-01-01`, to: now }
  return since({ this: 1, three: 3, six: 6, twelve: 12 }[range])
}

/** Colors follow the last 12 months, so a category keeps its color when the range changes. */
function pickColors(rows: FlowRow[], usual: FlowRow[]): { id: string; name: string; color: string }[] {
  const top = rows.filter((r) => r.total > 0).slice(0, seriesColors.length)
  const usualIds = usual.slice(0, seriesColors.length).map((r) => r.id)
  const free = seriesColors.filter((_, i) => !top.some((r) => r.id === usualIds[i]))
  return top.map((r) => ({ id: r.id, name: r.name, color: seriesColors[usualIds.indexOf(r.id)] ?? free.shift() ?? otherColor }))
    .sort((a, b) => seriesColors.findIndex((c) => c === a.color) - seriesColors.findIndex((c) => c === b.color))
}

export function Reports() {
  const { go, route } = useNav()
  const now = today()
  const asked = route.params['view']
  const [view, setView] = useState<View>(asked === 'income' || asked === 'flow' ? asked : 'spending')
  const [by, setBy] = useState<By>('category')
  const [range, setRange] = useState<Range>('six')
  const [custom, setCustom] = useState<Span>({ from: monthStart(now), to: now })
  const span = range === 'custom' ? custom : spanFor(range, now)

  const usual = useApi('getCashFlow', spanFor('twelve', now))
  const report = useQuery({
    queryKey: ['getCashFlow', 'report', span.from, span.to],
    queryFn: async () => {
      const buckets = bucketsOf(span), before = spanBefore(span, now)
      const [whole, earlier, ...parts] = await Promise.all([api.getCashFlow(span), api.getCashFlow(before), ...buckets.map((b) => api.getCashFlow(spanLink(b)))])
      return { span, before, whole, earlier, buckets: buckets.map((b, i) => ({ ...b, flow: parts[i] as CashFlow })) }
    }
  })

  const filters = (
    <div className="an-report-filters">
      <select className="input" aria-label="Date range" value={range} onChange={(e) => { if (isRange(e.target.value)) { if (e.target.value === 'custom') setCustom(span); setRange(e.target.value) } }}>
        {Object.entries(ranges).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      {range === 'custom' && <>
        <input className="input" type="date" aria-label="From" max={custom.to} value={custom.from} onChange={(e) => { if (e.target.value && e.target.value <= custom.to) setCustom({ ...custom, from: e.target.value }) }} />
        <span className="muted">to</span>
        <input className="input" type="date" aria-label="To" min={custom.from} value={custom.to} onChange={(e) => { if (e.target.value && e.target.value >= custom.from) setCustom({ ...custom, to: e.target.value }) }} />
      </>}
      {view !== 'flow' && <Segmented label="Group by" value={view === 'income' && by === 'merchant' ? 'category' : by} options={view === 'income' ? byOptions.slice(0, 2) : byOptions} onChange={setBy} />}
    </div>
  )
  const head = <Segmented label="Report" value={view} options={views} onChange={setView} />
  const error = report.error ?? usual.error
  if (!report.data || !usual.data) return <Page title="Reports" actions={head}>{filters}<ErrorNote error={error} /></Page>

  const { whole, earlier, buckets, before } = report.data
  const totals = flowTotals(whole), totalsBefore = flowTotals(earlier)
  const open = (link: Record<string, string>, at: Span = report.data.span) => go('transactions', { ...link, ...spanLink(at) })
  const nothing = !usual.data.byCategory.length && !whole.byCategory.length
    ? <Panel><Empty title="Nothing to report yet" action={<Button look="primary" onClick={() => go('settings')}>Connect a bank</Button>}>Connect a bank and this page will break down what comes in and what goes out.</Empty></Panel>
    : <Panel><Empty title="Nothing in these dates" action={range === 'twelve' ? undefined : <Button onClick={() => setRange('twelve')}>Show the last 12 months</Button>}>No income or spending was recorded between them.</Empty></Panel>

  if (view === 'flow') {
    const kept = totals.income - totals.expenses
    const usualGroups = flowRows(usual.data, 'expense', 'group')
    const colors = new Map(pickColors(flowRows(whole, 'expense', 'group'), usualGroups).map((c) => [c.id, c.color]))
    return (
      <Page title="Reports" actions={head}>
        {filters}<ErrorNote error={error} />
        {!totals.income && !totals.expenses ? nothing : <>
          <Panel>
            <div className="an-report-head">
              <Stat hero label={`${kept >= 0 ? 'Saved' : 'Taken from savings'}, ${spanName(report.data.span)}`} value={money(Math.abs(kept))} note={`${money(totals.income)} came in and ${money(totals.expenses)} went out`} />
            </div>
            <Sankey totals={whole.byCategory.filter((t) => t.category.kind !== 'transfer')} groupColor={(g) => colors.get(g) ?? otherColor} onOpen={(ids) => open({ categoryId: ids.join(',') })} />
          </Panel>
          <div className="cols">
            <Panel flush className="w7" title="Money out"><ReportTable rows={flowRows(whole, 'expense', 'category')} old={flowRows(earlier, 'expense', 'category')} total={totals.expenses} onOpen={open} before={spanName(before)} color={() => undefined} /></Panel>
            <Panel flush className="w5" title="Money in"><ReportTable rows={flowRows(whole, 'income', 'category')} old={flowRows(earlier, 'income', 'category')} total={totals.income} onOpen={open} before={spanName(before)} color={() => undefined} short /></Panel>
          </div>
        </>}
      </Page>
    )
  }

  const kind = view === 'income' ? 'income' : 'expense'
  const how = kind === 'income' && by === 'merchant' ? 'category' : by
  const rows = flowRows(whole, kind, how)
  const total = kind === 'income' ? totals.income : totals.expenses
  const totalBefore = kind === 'income' ? totalsBefore.income : totalsBefore.expenses
  const colors = pickColors(rows, flowRows(usual.data, kind, how))
  const colorOf = new Map(colors.map((c) => [c.id, c.color]))
  const perBucket = buckets.map((b) => {
    const values = new Map(flowRows(b.flow, kind, how).map((r) => [r.id, r.total]))
    const sum = flowTotals(b.flow)
    const named = colors.map((c) => values.get(c.id) ?? 0)
    return { named, other: (kind === 'income' ? sum.income : sum.expenses) - named.reduce((s, v) => s + v, 0) }
  })
  const series = colors.map((c, i) => ({ name: c.name, color: c.color, values: perBucket.map((b) => (b.named[i] ?? 0) / 100) }))
  if (perBucket.some((b) => b.other)) series.push({ name: 'Other', color: otherColor, values: perBucket.map((b) => b.other / 100) })
  const byWeek = buckets.length > 0 && (Date.parse(report.data.span.to) - Date.parse(report.data.span.from)) / 86_400_000 < 62
  return (
    <Page title="Reports" actions={head}>
      {filters}<ErrorNote error={error} />
      {!rows.length ? nothing : <>
        <Panel>
          <div className="an-report-head">
            <Stat hero label={`${kind === 'income' ? 'Income' : 'Spending'}, ${spanName(report.data.span)}`} value={money(total)} note={`${change(total, totalBefore)}${change(total, totalBefore) === 'No change' ? ' from ' : ' than '}${spanName(before)}`} />
            <Legend items={series.map(({ name, color }) => ({ name, color }))} />
          </div>
          <ColumnChart stacked height={280} ariaLabel={`${kind === 'income' ? 'Income' : 'Spending'} by ${byWeek ? 'week' : 'month'}`} labels={buckets.map((b) => b.short)} series={series} tipFormat={dollars}
            tipTitle={(i) => `${buckets[i]?.name ?? ''}, ${money(perBucket[i] ? perBucket[i].named.reduce((s, v) => s + v, perBucket[i].other) : 0)}`}
            onPick={(i) => { const b = buckets[i]; if (b) open({}, b) }} />
        </Panel>
        <Panel flush><ReportTable rows={rows} old={flowRows(earlier, kind, how)} total={total} onOpen={open} before={spanName(before)} color={(id) => colorOf.get(id) ?? otherColor} per={{ word: byWeek ? 'week' : 'month', count: byWeek ? buckets.length : Math.max(1, buckets.length) }} /></Panel>
      </>}
    </Page>
  )
}

type Column = 'name' | 'total' | 'before'
function ReportTable({ rows, old, total, before, color, onOpen, per, short }: { rows: FlowRow[]; old: FlowRow[]; total: number; before: string; color: (id: string) => string | undefined; onOpen: (link: Record<string, string>) => void; per?: { word: string; count: number }; short?: boolean }) {
  const [sort, setSort] = useState<{ by: Column; down: boolean }>({ by: 'total', down: true })
  const [all, setAll] = useState(false)
  const was = new Map(old.map((r) => [r.id, r.total]))
  const sorted = rows.toSorted((a, b) => (sort.down ? -1 : 1) * (sort.by === 'name' ? b.name.localeCompare(a.name) : sort.by === 'total' ? a.total - b.total : (was.get(a.id) ?? 0) - (was.get(b.id) ?? 0)))
  const limit = 12
  return <>
    <table className="table">
      <thead><tr><SortHead id="name" sort={sort} onSort={setSort}>Name</SortHead>{!short && <th className="r">Times</th>}{per && <th className="r">A {per.word}</th>}<th className="r">Share</th><SortHead id="total" sort={sort} onSort={setSort} right>Total</SortHead>{!short && <SortHead id="before" sort={sort} onSort={setSort} right>{before}</SortHead>}</tr></thead>
      <tbody>{(all ? sorted : sorted.slice(0, limit)).map((r) => (
        <tr key={r.id} className="click" onClick={() => onOpen(r.link)}>
          <td><Named color={color(r.id)} emoji={r.emoji}><button type="button" className="an-text-btn plain">{r.name}</button></Named></td>
          {!short && <td className="r muted">{r.count}</td>}
          {per && <td className="r muted">{money(r.total / per.count)}</td>}
          <td className="r muted">{total > 0 ? percent(r.total / total, 0) : ''}</td>
          <td className="r"><b>{money(r.total)}</b></td>
          {!short && <td className="r muted">{money(was.get(r.id) ?? 0)}</td>}
        </tr>))}</tbody>
    </table>
    {rows.length > limit && <div style={{ padding: '4px 20px 14px' }}><button type="button" className="an-text-btn" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button></div>}
  </>
}
