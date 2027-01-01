import './Reports.css'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import type { Cents, Counted, IsoDate, Profile, ReportFilter, ReportInput, ReportRow, ReportSide } from '@shared/types'
import { Button, ColumnChart, Empty, ErrorNote, Legend, otherColor, Page, Panel, Segmented, seriesColors, Stat } from '@ui'
import { api, useApi } from '../data'
import { addMonths, dollars, fullDate, monthEnd, monthStart, money, percent, today } from '../format'
import { useNav } from '../nav'
import { byOptions, change, Named, SortHead, type By } from './CashFlow.parts'
import { bucketsOf, spanBefore, spanName, type Span } from './CashFlow.periods'
import { Popover, useCategories } from './CategoryPicker'
import { DepositReview } from './Reports.Deposits'
import { chartImage } from './Reports.image'
import { Sankey } from './Reports.Sankey'
import { CommonFilters, DatesFilter, fromParams, noFilters, toParams, toQuery, useFilterNames, type Filters } from './TransactionFilters'
import { count } from './TransactionHelpers'

type View = 'spending' | 'income' | 'flow'
const views = [{ value: 'spending', label: 'Spending' }, { value: 'income', label: 'Income' }, { value: 'flow', label: 'Money flow' }] as const

const ranges = {
  this: 'This month', last: 'Last month', three: 'Last 3 months', six: 'Last 6 months', twelve: 'Last 12 months', year: 'This year', before: 'Last year'
} as const
type Range = keyof typeof ranges
const usualRange: Range = 'six', earliest = '1970-01-01'

function spanFor(range: Range, now: IsoDate): Span {
  const year = Number(now.slice(0, 4))
  const since = (months: number) => ({ from: addMonths(now, 1 - months), to: now })
  if (range === 'last') return { from: addMonths(now, -1), to: monthEnd(addMonths(now, -1)) }
  if (range === 'before') return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` }
  if (range === 'year') return { from: `${year}-01-01`, to: now }
  return since({ this: 1, three: 3, six: 6, twelve: 12 }[range])
}

/** `from` and `to` in the filters are only set for dates typed in. */
interface Choices { view: View; by: By; range: Range; filters: Filters }
const isRange = (value: string | undefined): value is Range => value !== undefined && Object.hasOwn(ranges, value)
const readChoices = (p: Record<string, string>): Choices => ({
  view: views.find((v) => v.value === p['view'])?.value ?? 'spending', by: byOptions.find((b) => b.value === p['by'])?.value ?? 'category',
  range: isRange(p['range']) ? p['range'] : usualRange, filters: fromParams(p)
})
const writeChoices = ({ view, by, range, filters }: Choices): Record<string, string> => ({ view, by, range, ...toParams(filters) })

/** What the report last showed, so coming back from anywhere finds it again. Kept in memory only, and apart for the demo. */
const last: { profile?: Profile; params: Record<string, string> } = { params: {} }

/** Colors follow the last 12 months, so a category keeps its color when the dates or filters change. */
function pickColors(rows: { id: string; name: string; total: Cents }[], usual: Record<string, Cents>): { id: string; name: string; color: string }[] {
  const top = rows.filter((r) => r.total > 0).slice(0, seriesColors.length)
  const usualIds = Object.entries(usual).sort((a, b) => b[1] - a[1]).slice(0, seriesColors.length).map(([id]) => id)
  const free = seriesColors.filter((_, i) => !top.some((r) => r.id === usualIds[i]))
  return top.map((r) => ({ id: r.id, name: r.name, color: seriesColors[usualIds.indexOf(r.id)] ?? free.shift() ?? otherColor }))
    .sort((a, b) => seriesColors.findIndex((c) => c === a.color) - seriesColors.findIndex((c) => c === b.color))
}

/** Days within an earlier year get that year written after them, so two years side by side can be told apart. */
function named(span: Span, now: IsoDate) {
  const name = spanName(span), year = span.from.slice(0, 4)
  return { from: span.from, to: span.to, name: name.includes(year) || year === now.slice(0, 4) ? name : `${name}, ${year}` }
}
const joined = <T,>(parts: T[]): (T | string)[] => parts.flatMap((p, i) => i === 0 ? [p] : [i === parts.length - 1 ? ' and ' : ', ', p])

export function Reports() {
  const { go, route } = useNav()
  const now = today()
  const profile = useApi('getStatus').data?.profile
  const [{ view, by, range, filters }, setChoices] = useState(() => readChoices(Object.keys(route.params).length || last.profile !== profile ? route.params : last.params))
  const choose = (patch: Partial<Choices>) => setChoices((c) => ({ ...c, ...patch }))
  const set = (patch: Partial<Filters>) => setChoices((c) => ({ ...c, filters: { ...c.filters, ...patch } }))
  const params = JSON.stringify(writeChoices({ view, by, range, filters }))
  useEffect(() => {
    const now = JSON.parse(params) as Record<string, string>
    Object.assign(last, { profile, params: now })
    // The address is swapped, not followed, so going back lands on this report without redrawing it now.
    history.replaceState(null, '', `#reports?${new URLSearchParams(now)}`)
  }, [params, profile])

  const { byId } = useCategories()
  const names = useFilterNames(filters)
  const accounts = useApi('listAccounts').data ?? []
  const chart = useRef<HTMLDivElement>(null)
  const typed = Boolean(filters.from && filters.to)
  const span: Span = typed ? filters : spanFor(range, now)
  const grouping: By = view === 'flow' ? 'category' : by
  const { from: _from, to: _to, ...filter } = toQuery({ ...noFilters, categoryIds: filters.categoryIds, accountIds: filters.accountIds, merchants: filters.merchants, tags: filters.tags, min: filters.min, max: filters.max })
  const input: ReportInput = { by: grouping, span: named(span, now), before: named(spanBefore(span, now), now), buckets: bucketsOf(span).map(({ from, to, name }) => ({ from, to, name })), filter: filter satisfies ReportFilter }
  const report = useApi('getReport', input)

  const setDates = (dates: { from?: string; to?: string }) => {
    const next = { from: span.from, to: span.to, ...dates }
    if (next.from >= earliest && next.to >= next.from) set(next)
  }
  const bar = (
    <div className="an-report-filters">
      <DatesFilter text={typed ? `${fullDate(span.from)} to ${fullDate(span.to)}` : ranges[range]} on={typed || range !== usualRange} onClear={() => choose({ range: usualRange, filters: { ...filters, from: '', to: '' } })} from={span.from} to={span.to} onChange={setDates}
        presets={(Object.keys(ranges) as Range[]).map((id) => ({ name: ranges[id], active: !typed && range === id, pick: () => choose({ range: id, filters: { ...filters, from: '', to: '' } }) }))} />
      <CommonFilters filters={filters} set={set} categories={(c) => c.kind !== 'transfer'} />
      {names.active.length > 0 && <button type="button" className="link" onClick={() => set({ ...noFilters, from: filters.from, to: filters.to })}>Clear filters</button>}
      {view !== 'flow' && <Segmented label="Group by" value={by} options={byOptions} onChange={(by) => choose({ by })} />}
    </div>
  )
  const pick = <Segmented label="Report" value={view} options={views} onChange={(view) => choose({ view })} />
  if (!report.data || (view === 'flow' && report.data.asked.by !== 'category')) return <Page title="Reports" actions={pick}>{bar}<ErrorNote error={report.error} /></Page>

  const { asked, income, expense, leftOut } = report.data
  const open = (patch: Partial<Filters>, at: Span = asked.span) => go('transactions', { ...toParams({ ...filters, ...patch, from: at.from, to: at.to }), back: 'reports' })
  const openRow = (counted: Counted) => (row: ReportRow) => open({ counted, ...(asked.by === 'merchant' ? { merchants: [row.id] } : { categoryIds: row.categoryIds }) })
  const byWeek = (Date.parse(asked.span.to) - Date.parse(asked.span.from)) / 86_400_000 < 62
  const slot = byWeek ? 'week' : asked.buckets.length > 1 && (Date.parse(asked.span.to) - Date.parse(asked.span.from)) / 86_400_000 > 740 ? 'quarter' : 'month'

  const left = [
    ...(leftOut.transfers ? [{ text: count(leftOut.transfers, 'transfer'), open: () => open({ counted: 'transfer' }) }] : []),
    ...(leftOut.excluded ? [{ text: `${count(leftOut.excluded, 'transaction')} you left out`, open: () => open({ counted: 'excluded' }) }] : []),
    ...(leftOut.hiddenAccounts ? [{ text: `${count(leftOut.hiddenAccounts, 'transaction')} in hidden accounts`, open: () => open({ accountIds: accounts.filter((a) => a.hidden).map((a) => a.id) }) }] : [])
  ]
  const period = `${asked.span.name}, ${view === 'flow' ? 'from where it came to where it went' : `by ${slot}, grouped by ${asked.by}`}.`
  const scope = <p className="an-scope">{period}{left.length > 0 && <> Leaves out {joined<ReactNode>(left.map((l) => <button key={l.text} type="button" className="link" onClick={l.open}>{l.text}</button>))}.</>}</p>
  const scopeLines = [period, ...(names.active.length ? [`Only ${joined(names.active).join('')}.`] : []), ...(left.length ? [`Leaves out ${joined(left.map((l) => l.text)).join('')}.`] : [])]

  const page = (body: ReactNode, legend?: { title: string; value: string; legend: { name: string; color: string }[] }) => (
    <Page title="Reports" actions={<>{legend && <Export input={asked} view={view} filters={filters} picture={async () => {
      const svg = chart.current?.querySelector('svg')
      if (!svg) throw new Error('There is no chart to save.')
      return chartImage(svg, { ...legend, lines: scopeLines })
    }} />}{pick}</>}>
      {bar}<ErrorNote error={report.error} />
      <DepositReview from={asked.span.from} to={asked.span.to} />
      {body}
    </Page>
  )
  const nothing = !Object.keys(income.usual).length && !Object.keys(expense.usual).length && !names.active.length
    ? <Empty title="Nothing to report yet" action={<Button look="primary" onClick={() => go('settings')}>Connect a bank</Button>}>Connect a bank and this page will break down what comes in and what goes out.</Empty>
    : names.active.length
      ? <Empty title="Nothing matches these filters" action={<Button onClick={() => set({ ...noFilters, from: filters.from, to: filters.to })}>Clear filters</Button>}>{scope}</Empty>
      : <Empty title="Nothing in these dates" action={!typed && range === 'twelve' ? undefined : <Button onClick={() => choose({ range: 'twelve', filters: { ...filters, from: '', to: '' } })}>Show the last 12 months</Button>}>{scope}</Empty>

  if (view === 'flow') {
    if (!income.rows.length && !expense.rows.length) return page(<Panel>{nothing}</Panel>)
    const kept = income.total - expense.total
    const groupOf = (id: string) => byId.get(id)?.group ?? 'Other'
    const byGroup = (totals: [id: string, total: Cents][]) => totals.reduce<Record<string, Cents>>((all, [id, total]) => ({ ...all, [groupOf(id)]: (all[groupOf(id)] ?? 0) + total }), {})
    const groups = Object.entries(byGroup(expense.rows.map((r) => [r.id, r.total]))).map(([id, total]) => ({ id, name: id, total })).sort((a, b) => b.total - a.total)
    const picked = pickColors(groups, byGroup(Object.entries(expense.usual)))
    const colors = new Map(picked.map((c) => [c.id, c.color]))
    const title = `${kept >= 0 ? 'Saved' : 'Taken from savings'}, ${asked.span.name}`
    const totals = [...income.rows, ...expense.rows].flatMap((r) => { const category = byId.get(r.id); return category ? [{ category, total: r.total, count: r.count }] : [] })
    return page(<>
      <Panel className="an-wide">
        <div className="an-report-head">
          <div><Stat hero label={title} value={money(Math.abs(kept))} note={`${money(income.total)} came in and ${money(expense.total)} went out`} />{scope}</div>
        </div>
        <div ref={chart}><Sankey totals={totals} groupColor={(g) => colors.get(g) ?? otherColor} onOpen={(ids) => open({ categoryIds: ids, counted: byId.get(ids[0] ?? '')?.kind === 'income' ? 'income' : 'expense' })} /></div>
      </Panel>
      <div className="cols">
        <Panel flush className="w7" title="Money out"><ReportTable rows={expense.rows} total={expense.total} onOpen={openRow('expense')} before={asked.before.name} color={() => undefined} /></Panel>
        <Panel flush className="w5" title="Money in"><ReportTable rows={income.rows} total={income.total} onOpen={openRow('income')} before={asked.before.name} color={() => undefined} short /></Panel>
      </div>
    </>, { title, value: money(Math.abs(kept)), legend: [] })
  }

  const counted: Counted = view === 'income' ? 'income' : 'expense'
  const side: ReportSide = view === 'income' ? income : expense
  if (!side.rows.length) return page(<Panel>{nothing}</Panel>)
  const colors = pickColors(side.rows, side.usual)
  const colorOf = new Map(colors.map((c) => [c.id, c.color]))
  const rowOf = new Map(side.rows.map((r) => [r.id, r]))
  const rest = side.rows.filter((r) => !colorOf.has(r.id))
  const at = (rows: ReportRow[], i: number) => rows.reduce((sum, r) => sum + (r.parts[i] ?? 0), 0)
  const series = colors.map((c) => ({ name: c.name, color: c.color, values: (rowOf.get(c.id)?.parts ?? []).map((v) => v / 100) }))
  if (rest.some((r) => r.parts.some(Boolean))) series.push({ name: 'Other', color: otherColor, values: asked.buckets.map((_, i) => at(rest, i) / 100) })
  const bars = asked.buckets.map((_, i) => at(side.rows, i))
  const short = bucketsOf(asked.span).map((b) => b.short)
  const title = `${view === 'income' ? 'Income' : 'Spending'}, ${asked.span.name}`
  const moved = change(side.total, side.before)
  return page(<>
    <Panel>
      <div className="an-report-head">
        <div><Stat hero label={title} value={money(side.total)} note={`${moved}${moved === 'No change' ? ' from ' : ' than '}${asked.before.name}`} />{scope}</div>
        <Legend items={series.map(({ name, color }) => ({ name, color }))} />
      </div>
      <div ref={chart}><ColumnChart stacked height={300} ariaLabel={`${view === 'income' ? 'Income' : 'Spending'} by ${slot}`} labels={short} series={series} totals={bars.map((b) => money(b))} tipFormat={dollars}
        tipTitle={(i) => `${asked.buckets[i]?.name ?? ''}, ${money(bars[i] ?? 0)}`} tipExtra={(i) => <Rest rows={rest} index={i} />}
        onPick={(i) => { const bucket = asked.buckets[i]; if (bucket) open({ counted }, bucket) }} /></div>
    </Panel>
    <Panel flush><ReportTable rows={side.rows} total={side.total} onOpen={openRow(counted)} before={asked.before.name} color={(id) => colorOf.get(id) ?? otherColor} per={{ word: slot, count: Math.max(1, asked.buckets.length) }} /></Panel>
  </>, { title, value: money(side.total), legend: series.map(({ name, color }) => ({ name, color })) })
}

const restShown = 5
/** The largest parts of "Other" in one bar. */
function Rest({ rows, index }: { rows: ReportRow[]; index: number }) {
  const parts = rows.map((r) => ({ id: r.id, name: r.name, value: r.parts[index] ?? 0 })).filter((r) => r.value).sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
  if (!parts.length) return null
  return (
    <div className="an-rest small">
      <div className="t">In Other</div>
      {parts.slice(0, restShown).map((p) => <div className="l" key={p.id}><span className="truncate">{p.name}</span><b>{money(p.value)}</b></div>)}
      {parts.length > restShown && <div className="muted">and {parts.length - restShown} more</div>}
    </div>
  )
}

function Export({ input, view, filters, picture }: { input: ReportInput; view: View; filters: Filters; picture: () => Promise<Uint8Array> }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const save = useMutation({ mutationFn: (work: () => Promise<{ type: 'saved'; path: string } | { type: 'cancelled' }>) => work() })
  const sides = view === 'flow' ? ['expense', 'income'] as const : view === 'income' ? ['income'] as const : ['expense'] as const
  const word = { expense: 'Spending', income: 'Income' }
  const items = [
    { name: 'Chart as a picture', kind: 'PNG', work: async () => api.saveChart({ png: await picture() }) },
    ...sides.map((side) => ({ name: `${word[side]} table`, kind: 'CSV', work: () => api.exportReport({ ...input, side }) })),
    ...sides.map((side) => ({ name: `${word[side]} transactions`, kind: 'CSV', work: () => api.exportTransactions(toQuery({ ...filters, from: input.span.from, to: input.span.to, counted: side })) }))
  ]
  return (
    <>
      {save.error ? <span className="loss small" role="alert">{save.error.message}</span> : save.data?.type === 'saved' && <span className="muted small truncate" role="status" style={{ maxWidth: 340 }} title={save.data.path}>Saved {save.data.path.split(/[\\/]/).at(-1)}</span>}
      <Button disabled={save.isPending} aria-haspopup="menu" onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}><Download size={16} />Export</Button>
      {anchor && <Popover anchor={anchor} label="Export" width={250} onClose={() => setAnchor(null)}>
        <div className="pop-list" role="menu">{items.map((item) => <button key={item.name} type="button" role="menuitem" className="pop-option" onClick={() => { setAnchor(null); save.mutate(item.work) }}><span className="grow">{item.name}</span><span className="muted small">{item.kind}</span></button>)}</div>
      </Popover>}
    </>
  )
}

type Column = 'name' | 'total' | 'before'
function ReportTable({ rows, total, before, color, onOpen, per, short }: { rows: ReportRow[]; total: number; before: string; color: (id: string) => string | undefined; onOpen: (row: ReportRow) => void; per?: { word: string; count: number }; short?: boolean }) {
  const [sort, setSort] = useState<{ by: Column; down: boolean }>({ by: 'total', down: true })
  const [all, setAll] = useState(false)
  const sorted = rows.toSorted((a, b) => (sort.down ? -1 : 1) * (sort.by === 'name' ? b.name.localeCompare(a.name) : sort.by === 'total' ? a.total - b.total : a.before - b.before))
  const limit = 12
  return <>
    <table className="table">
      <thead><tr><SortHead id="name" sort={sort} onSort={setSort}>Name</SortHead>{!short && <th className="r">Times</th>}{per && <th className="r">A {per.word}</th>}<th className="r">Share</th><SortHead id="total" sort={sort} onSort={setSort} right>Total</SortHead>{!short && <SortHead id="before" sort={sort} onSort={setSort} right>{before}</SortHead>}</tr></thead>
      <tbody>{(all ? sorted : sorted.slice(0, limit)).map((r) => (
        <tr key={r.id} className="click" onClick={() => onOpen(r)}>
          <td><Named color={color(r.id)} emoji={r.emoji}><button type="button" className="an-text-btn plain">{r.name}</button></Named></td>
          {!short && <td className="r muted">{r.count}</td>}
          {per && <td className="r muted">{money(r.total / per.count)}</td>}
          <td className="r muted">{total > 0 ? percent(r.total / total, 0) : ''}</td>
          <td className="r"><b>{money(r.total)}</b></td>
          {!short && <td className="r muted">{money(r.before)}</td>}
        </tr>))}</tbody>
    </table>
    {rows.length > limit && <div style={{ padding: '4px 20px 14px' }}><button type="button" className="an-text-btn" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button></div>}
  </>
}
