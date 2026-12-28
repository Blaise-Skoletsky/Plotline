import './Investments.css'
import { useState } from 'react'
import type { Cents, Holding, InvestmentActivity, IsoDate, Portfolio } from '@shared/types'
import { Button, ColumnChart, Dialog, Empty, ErrorNote, LineChart, Money, otherColor, Page, Panel, Segmented, SegmentBar, seriesColors, Sparkline, Stat, Switch } from '@ui'
import { useApi } from '../data'
import { addDays, addMonths, dollars, fullDate, money, moneyExact, monthName, percent, shortMonth, today } from '../format'
import { useNav } from '../nav'
import { Facts, Named, SortHead } from './CashFlow.parts'
import { timeLabels } from './CashFlow.periods'
import { portfolioTotals, positions, type Position } from './Investments.positions'

const classNames: Record<Holding['assetClass'], string> = { stock: 'Stocks', etf: 'ETFs', 'mutual fund': 'Mutual funds', bond: 'Bonds', crypto: 'Crypto', cash: 'Cash', other: 'Other' }
const classColors: Record<Holding['assetClass'], string> = { stock: 'var(--c1)', etf: 'var(--c5)', 'mutual fund': 'var(--c3)', bond: 'var(--c2)', crypto: 'var(--c4)', cash: 'var(--c6)', other: 'var(--c-other)' }
const activityNames: Record<InvestmentActivity['type'], string> = { buy: 'Bought', sell: 'Sold', dividend: 'Dividend', interest: 'Interest', fee: 'Fee', transfer: 'Transfer' }
const ranges = [{ value: '1', label: '1M' }, { value: '3', label: '3M' }, { value: '6', label: '6M' }, { value: '12', label: '1Y' }, { value: 'all', label: 'All' }] as const
type RangeId = (typeof ranges)[number]['value']

/** A single company or coin above this share gets a warning. A fund already spreads its money out, so it gets a plain note. */
const largeShare = 0.2
const spread = new Set<Holding['assetClass']>(['etf', 'mutual fund', 'bond'])
const signed = (cents: Cents) => `${cents > 0 ? '+' : ''}${money(cents)}`
const signedPercent = (share: number, digits = 1) => `${share > 0 ? '+' : ''}${percent(share, digits)}`
const tone = (n: number | null) => (n === null || Math.abs(n) < 1e-9 ? '' : n > 0 ? 'gain' : 'loss')
const labelFor = (p: { ticker: string | null; name: string }) => p.ticker ?? p.name

export function Investments() {
  const { go } = useNav()
  const query = useApi('getPortfolio')
  const [opened, setOpened] = useState<Position | null>(null)
  const data = query.data
  if (!data) return <Page title="Investments"><ErrorNote error={query.error} /></Page>
  if (!data.holdings.length) return <Page title="Investments"><ErrorNote error={query.error} /><Panel><Empty title="No holdings yet" action={<Button look="primary" onClick={() => go('settings')}>Connect a brokerage</Button>}>Connect a brokerage or a retirement account and this page will show what you hold, what it cost and how it has moved.</Empty></Panel></Page>

  const merged = positions(data.holdings, true)
  const totals = portfolioTotals(data.holdings)
  return (
    <Page title="Investments">
      <ErrorNote error={query.error} />
      <Value portfolio={data} />
      <LargeHolding rows={merged} total={totals.value} />
      <Holdings holdings={data.holdings} total={totals.value} onOpen={setOpened} />
      <div className="cols">
        <div className="w6 stack" style={{ gap: 20 }}>
          <Panel title="Where the money is"><Allocation holdings={data.holdings} /></Panel>
          <Panel title="Biggest gains and losses"><Movers rows={merged} onOpen={setOpened} /></Panel>
        </div>
        <div className="w6 stack" style={{ gap: 20 }}>
          <Panel title="Dividends"><Dividends activity={data.activity} /></Panel>
          <Panel flush title="Activity"><Activity rows={data.activity} /></Panel>
        </div>
      </div>
      {opened && <Detail position={opened} activity={data.activity} total={totals.value} onClose={() => setOpened(null)} />}
    </Page>
  )
}

function Value({ portfolio }: { portfolio: Portfolio }) {
  const [range, setRange] = useState<RangeId>('12')
  const now = today()
  const { holdings, history } = portfolio
  const from = range === 'all' ? '' : addDays(addMonths(now, -Number(range)), Number(now.slice(8)) - 1)
  const inRange = history.filter((h) => h.date >= from)
  const points = inRange.length > 1 ? inRange : history
  const t = portfolioTotals(holdings)
  const first = points[0], last = points.at(-1)
  const moved = first && last ? last.value - first.value : null
  return (
    <Panel>
      <div className="an-lead">
        <div className="an-side">
          <Stat hero label="Portfolio value" value={money(t.value)} />
          <Facts rows={[
            { label: "Today's change", value: t.day === null ? 'Not known yet' : <span className={tone(t.day)}>{signed(t.day)}</span>, note: t.dayShare === null ? 'Needs a second day of prices' : signedPercent(t.dayShare, 2) },
            { label: 'Total gain', value: t.gain === null ? 'No cost on file' : <span className={tone(t.gain)}>{signed(t.gain)}</span>, note: t.gainShare === null ? undefined : `${signedPercent(t.gainShare)} on ${money(t.cost)}` }
          ]} />
          {t.missing.length > 0 && <p className="small muted">{t.missing.length} {t.missing.length === 1 ? 'holding has' : 'holdings have'} no cost on file, worth {money(t.missingValue)}. The total gain leaves {t.missing.length === 1 ? 'it' : 'them'} out.</p>}
        </div>
        <div className="stack">
          <div className="row spread wrap"><span className="muted">{moved !== null && first ? <>{signed(moved)} since {fullDate(first.date)}, including money you added or took out</> : 'The chart starts once there are two days of values.'}</span><Segmented label="Time range" value={range} options={ranges} onChange={setRange} /></div>
          <LineChart ariaLabel="Portfolio value over time" height={250} tickEvery={1} labels={timeLabels(points.map((p) => p.date))} series={[{ name: 'Value', color: 'var(--c1)', values: points.map((p) => p.value / 100), fill: true }]} tipTitle={(i) => fullDate(points[i]?.date ?? now)} tipFormat={dollars} />
        </div>
      </div>
    </Panel>
  )
}

function LargeHolding({ rows, total }: { rows: Position[]; total: Cents }) {
  const large = rows.filter((p) => p.assetClass !== 'cash' && p.value > total * largeShare).sort((a, b) => b.value - a.value)
  const single = large.find((p) => !spread.has(p.assetClass)), fund = large[0]
  if (single) return <div className="notice"><b>{labelFor(single)} is {percent(single.value / total, 0)} of your portfolio.</b> A 30% fall in it alone would take {percent((single.value / total) * .3, 0)}, or {money(single.value * .3)}, off the total.</div>
  if (fund) return <p className="muted">{labelFor(fund)} is your largest holding at {percent(fund.value / total, 0)} of the portfolio. It is a fund, so that money is already spread over many companies or bonds.</p>
  return null
}

type Column = 'name' | 'value' | 'gain' | 'gainShare' | 'dayChange' | 'share'
function Holdings({ holdings, total, onOpen }: { holdings: Holding[]; total: Cents; onOpen: (p: Position) => void }) {
  const [merge, setMerge] = useState(true)
  const [sort, setSort] = useState<{ by: Column; down: boolean }>({ by: 'value', down: true })
  const of = (p: Position) => (sort.by === 'share' ? p.value : sort.by === 'name' ? null : p[sort.by])
  const rows = positions(holdings, merge).sort((a, b) => {
    if (sort.by === 'name') return (sort.down ? 1 : -1) * labelFor(a).localeCompare(labelFor(b))
    const x = of(a), y = of(b)
    return x === null ? (y === null ? 0 : 1) : y === null ? -1 : (sort.down ? y - x : x - y)
  })
  const repeats = new Set(holdings.map((h) => h.ticker ?? h.name)).size < holdings.length
  const head = { sort, onSort: setSort }, since = addDays(today(), -90)
  return (
    <Panel flush title="Holdings" actions={repeats && <label className="row small muted" style={{ cursor: 'pointer' }}>Combine accounts<Switch label="Combine the same holding across accounts" checked={merge} onChange={setMerge} /></label>}>
      <table className="table an-holdings-table">
        <thead><tr><SortHead id="name" {...head}>Holding</SortHead><th className="wide">Last 90 days</th><SortHead id="value" {...head} right>Value</SortHead><SortHead id="dayChange" {...head} right>Today</SortHead><SortHead id="gain" {...head} right>Gain</SortHead><SortHead id="gainShare" {...head} right>Gain %</SortHead><SortHead id="share" {...head} right>Share</SortHead></tr></thead>
        <tbody>{rows.map((p) => {
          const recent = p.prices.filter((x) => x.date >= since).map((x) => x.price), rising = (recent.at(-1) ?? 0) >= (recent[0] ?? 0)
          const lacking = p.parts.filter((h) => h.costBasis === null)
          return (
            <tr key={p.id} className="click" onClick={() => onOpen(p)}>
              <td><button type="button" className="an-text-btn plain tick">{labelFor(p)}</button><div className="small muted truncate sub">{p.ticker ? p.name : p.name === classNames[p.assetClass] ? '' : classNames[p.assetClass]}{merge ? (p.parts.length > 1 ? `, ${p.parts.length} accounts` : '') : `, ${p.parts[0]?.accountName ?? ''}`}</div></td>
              <td className="wide">{p.assetClass === 'cash' ? null : <Sparkline values={recent} color={rising ? 'var(--gain)' : 'var(--loss)'} />}</td>
              <td className="r"><b>{money(p.value)}</b></td>
              <td className="r">{p.dayChange === null ? '' : <><span className={tone(p.dayChange)}>{signed(p.dayChange)}</span>{p.dayShare !== null && <div className="small muted">{signedPercent(p.dayShare, 2)}</div>}</>}</td>
              {p.assetClass === 'cash' ? <td className="r" colSpan={2} /> : p.gain === null ? <td className="r muted" colSpan={2}>{lacking.length === p.parts.length ? 'No cost on file' : `No cost in ${lacking.map((h) => h.accountName).join(', ')}`}</td> : <><td className="r"><span className={tone(p.gain)}>{signed(p.gain)}</span></td><td className="r"><span className={tone(p.gain)}>{p.gainShare === null ? '' : signedPercent(p.gainShare)}</span></td></>}
              <td className="r muted">{percent(p.value / total, 1)}</td>
            </tr>
          )
        })}</tbody>
      </table>
    </Panel>
  )
}

function Movers({ rows, onOpen }: { rows: Position[]; onOpen: (p: Position) => void }) {
  const known = rows.filter((p) => p.gain !== null).sort((a, b) => (b.gain ?? 0) - (a.gain ?? 0))
  const list = (title: string, picked: Position[], none: string) => (
    <div><h3>{title}</h3>{picked.length ? <table className="table"><tbody>{picked.map((p) => (
      <tr key={p.id} className="click" onClick={() => onOpen(p)}><td><button type="button" className="an-text-btn plain">{labelFor(p)}</button></td><td className="r"><span className={tone(p.gain)}>{signed(p.gain ?? 0)}</span><div className="small muted">{p.gainShare === null ? '' : signedPercent(p.gainShare)}</div></td></tr>))}</tbody></table> : <p className="small muted">{none}</p>}</div>
  )
  return <div className="an-movers">{list('Up most', known.filter((p) => (p.gain ?? 0) > 0).slice(0, 5), 'Nothing is above what it cost.')}{list('Down most', known.filter((p) => (p.gain ?? 0) < 0).reverse().slice(0, 5), 'Nothing is below what it cost.')}</div>
}

function Allocation({ holdings }: { holdings: Holding[] }) {
  const [by, setBy] = useState<'class' | 'account'>('class')
  const groups = [...Map.groupBy(holdings, (h) => (by === 'class' ? h.assetClass : h.accountName))].map(([key, list]) => ({ key, value: list.reduce((t, h) => t + h.value, 0), assetClass: list[0]?.assetClass ?? 'other' as const })).sort((a, b) => b.value - a.value)
  const total = groups.reduce((t, g) => t + g.value, 0)
  const parts = groups.map((g, i) => ({ name: by === 'class' ? classNames[g.assetClass] : g.key, value: Math.max(0, g.value), text: money(g.value), color: by === 'class' ? classColors[g.assetClass] : seriesColors[i] ?? otherColor }))
  return (
    <div className="an-alloc">
      <div><Segmented label="Split by" value={by} options={[{ value: 'class', label: 'Asset class' }, { value: 'account', label: 'Account' }]} onChange={setBy} /></div>
      <SegmentBar label="Portfolio split" parts={parts} />
      <table className="table"><tbody>{parts.map((p) => <tr key={p.name}><td><Named color={p.color}>{p.name}</Named></td><td className="r">{p.text}</td><td className="r muted">{total > 0 ? percent(p.value / total, 1) : ''}</td></tr>)}</tbody></table>
    </div>
  )
}

function Dividends({ activity }: { activity: InvestmentActivity[] }) {
  const now = today()
  const months = Array.from({ length: 12 }, (_, i) => addMonths(now, i - 11).slice(0, 7))
  const paid = activity.filter((a) => a.type === 'dividend' && a.date.slice(0, 7) >= (months[0] ?? ''))
  const sums = months.map((m) => paid.filter((a) => a.date.startsWith(m)).reduce((t, a) => t + a.amount, 0))
  const total = sums.reduce((t, s) => t + s, 0)
  if (!paid.length) return <p className="muted">No dividends were paid in the last 12 months.</p>
  return <div className="stack"><Stat label="Last 12 months" value={money(total)} note={`${money(total / 12)} a month on average`} /><ColumnChart ariaLabel="Dividends by month" height={170} labels={months.map((m) => shortMonth(m))} tipTitle={(i) => monthName(months[i] ?? now)} tipFormat={(v) => moneyExact(v * 100)} series={[{ name: 'Dividends', color: 'var(--c1)', values: sums.map((s) => s / 100) }]} /></div>
}

function Activity({ rows }: { rows: InvestmentActivity[] }) {
  const [count, setCount] = useState(8)
  const sorted = rows.toSorted((a, b) => b.date.localeCompare(a.date))
  if (!sorted.length) return <Empty title="No activity yet">Buys, sells and dividends will be listed here once your bank sends them.</Empty>
  return <>
    <ActivityTable rows={sorted.slice(0, count)} />
    {sorted.length > count && <div className="an-table-foot"><button type="button" className="an-text-btn" onClick={() => setCount(count + 20)}>Show more</button></div>}
  </>
}

function describe(a: InvestmentActivity): string {
  if (a.type !== 'buy' && a.type !== 'sell') return a.ticker ? `${a.ticker} ${activityNames[a.type].toLowerCase()}` : activityNames[a.type]
  return `${activityNames[a.type]} ${a.quantity ? `${shares(a.quantity)} ` : ''}${a.ticker ?? a.name}`
}
const shares = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 4 })

function ActivityTable({ rows }: { rows: InvestmentActivity[] }) {
  return <table className="table"><tbody>{rows.map((a) => (
    <tr key={a.id}><td><div>{describe(a)}</div><div className="small muted truncate">{a.accountName}</div></td><td className="muted" style={{ whiteSpace: 'nowrap' }}>{fullDate(a.date)}</td><td className="r"><Money cents={a.amount} color="flow" sign /></td></tr>))}</tbody></table>
}

function Detail({ position: p, activity, total, onClose }: { position: Position; activity: InvestmentActivity[]; total: Cents; onClose: () => void }) {
  const now: IsoDate = today()
  const own = activity.filter((a) => (p.ticker ? a.ticker === p.ticker : a.name === p.name)).sort((a, b) => b.date.localeCompare(a.date))
  const each = p.cost !== null && p.quantity ? p.cost / 100 / p.quantity : null
  const exact = (v: number) => moneyExact(v * 100)
  return (
    <Dialog shape="drawer" title={labelFor(p)} onClose={onClose}>
      <Stat label={p.ticker ? p.name : classNames[p.assetClass]} value={moneyExact(p.value)} note={`${shares(p.quantity)} at ${exact(p.price)}`} />
      {p.prices.length > 1 && p.assetClass !== 'cash' && <div className="stack" style={{ gap: 6 }}>
        <LineChart ariaLabel={`Price of ${labelFor(p)}`} height={190} tickEvery={1} labels={timeLabels(p.prices.map((x) => x.date), 6)} format={(v) => dollars(v)} tipFormat={exact} tipTitle={(i) => fullDate(p.prices[i]?.date ?? now)}
          series={[{ name: 'Price', color: 'var(--c1)', values: p.prices.map((x) => x.price) }, ...(each !== null ? [{ name: 'Your average cost', color: 'var(--ink-3)', dashed: true, values: p.prices.map(() => each) }] : [])]} />
        {each !== null && <p className="small muted">The dashed line is what you paid per share on average.</p>}
      </div>}
      <Facts rows={[
        { label: "Today's change", value: p.dayChange === null ? 'Not known yet' : <span className={tone(p.dayChange)}>{signed(p.dayChange)}</span>, note: p.dayShare === null ? undefined : signedPercent(p.dayShare, 2) },
        ...(p.assetClass === 'cash' ? [] : [
          { label: 'Total gain', value: p.gain === null ? 'No cost on file' : <span className={tone(p.gain)}>{signed(p.gain)}</span>, note: p.gainShare === null ? undefined : signedPercent(p.gainShare) },
          { label: 'Cost per share', value: each === null ? 'No cost on file' : exact(each), note: p.cost === null ? undefined : `${money(p.cost)} in all` }]),
        { label: 'Share of portfolio', value: percent(p.value / total, 1) }
      ]} />
      {(p.parts.length > 1 || p.cost === null) && p.assetClass !== 'cash' && <div><h3>By account</h3><table className="table"><tbody>{p.parts.map((h) => <tr key={h.id}><td>{h.accountName}<div className="small muted">{shares(h.quantity)} {h.costBasis === null ? 'with no cost on file' : h.quantity ? `at ${exact(h.costBasis / 100 / h.quantity)} each` : ''}</div></td><td className="r">{money(h.value)}</td></tr>)}</tbody></table>
        {p.cost === null && <p className="small muted" style={{ marginTop: 8 }}>Your brokerage did not send what you paid, so the gain cannot be worked out.</p>}</div>}
      <div><h3>Activity</h3>{own.length ? <ActivityTable rows={own.slice(0, 12)} /> : <p className="small muted" style={{ marginTop: 6 }}>No buys, sells or dividends on file for this holding.</p>}</div>
    </Dialog>
  )
}
