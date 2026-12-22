import { Fragment, useMemo, useState } from 'react'
import { scaleLinear } from 'd3-scale'
import { ChevronRight } from 'lucide-react'
import { ColumnChart, Legend, LineChart, Panel, Segmented, Tip, useWidth } from '@ui'
import type { OutcomeRange, PlanBalances, PlanYear, Projection } from '@shared/plan'
import { dollars, percent, shortDollars } from '../../format'

type View = 'parts' | 'flow' | 'range' | 'years'
const views = [{ value: 'parts', label: "What it's made of" }, { value: 'flow', label: 'Money in and out' }, { value: 'range', label: 'Likely range' }, { value: 'years', label: 'Year by year' }] as const

export function Views({ projection, range, inToday }: { projection: Projection; range: OutcomeRange | null; inToday: boolean }) {
  const [view, setView] = useState<View>('parts')
  const [openAge, setOpenAge] = useState<number | null>(null)
  const { years } = projection
  const scale = (y: PlanYear) => (inToday ? y.toToday : 1)
  return (
    <Panel title="Your plan over time" actions={<Segmented label="View" value={view} options={views} onChange={setView} />} className="views">
      {view === 'parts' && <Parts years={years} scale={scale} />}
      {view === 'flow' && <Flow years={years} scale={scale} onPick={(age) => { setOpenAge(age); setView('years') }} />}
      {view === 'range' && <Range years={years} range={range} scale={scale} />}
      {view === 'years' && <YearTable projection={projection} scale={scale} openAge={openAge} setOpenAge={setOpenAge} />}
    </Panel>
  )
}

type Scale = (year: PlanYear) => number
const ageLabel = (y: PlanYear) => `Age ${y.age}, ${y.year}`

const parts: { key: string; name: string; color: string; of: (b: PlanBalances) => number; below?: true }[] = [
  { key: 'cash', name: 'Cash', color: 'var(--c6)', of: (b) => b.cash },
  { key: 'taxable', name: 'Taxable investments', color: 'var(--c1)', of: (b) => b.taxable },
  { key: 'pretax', name: '401(k) and similar', color: 'var(--c5)', of: (b) => b.pretax },
  { key: 'roth', name: 'Roth', color: 'var(--c3)', of: (b) => b.roth },
  { key: 'homes', name: 'Homes', color: 'var(--c2)', of: (b) => b.homes },
  { key: 'other', name: 'Other things you own', color: 'var(--c-other)', of: (b) => b.other },
  { key: 'owed', name: 'Mortgages and debts', color: 'var(--c4)', of: (b) => b.mortgages + b.debts, below: true }
]

/** What is owned piles up from zero and what is owed hangs below it. */
function Parts({ years, scale }: { years: PlanYear[]; scale: Scale }) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState<number | null>(null)
  const height = 300, left = 58, bottom = height - 24, right = Math.max(left + 1, width - 12), last = Math.max(1, years.length - 1)
  const used = parts.filter((p) => years.some((y) => Math.abs(p.of(y.balances)) >= 1))
  const layers = useMemo(() => {
    const up = years.map(() => 0), down = years.map(() => 0)
    return used.map((p) => ({ ...p, band: years.map((y, i): [number, number] => { const v = p.of(y.balances) * scale(y), pile = p.below ? down : up, from = pile[i]!; pile[i] = from + v; return [from, from + v] }) }))
  }, [years, scale])
  const ends = layers.flatMap((l) => l.band.map((b) => b[1]))
  const top = scaleLinear().domain([0, Math.max(1, ...ends)]).nice(4).domain()[1]!
  const y = scaleLinear().domain([Math.min(0, ...ends), top]).range([bottom, 10])
  const x = (i: number) => left + (i / last) * (right - left)
  const shape = (band: [number, number][]) => `M${band.map((b, i) => `${x(i)},${y(b[1])}`).join('L')}L${band.map((b, i) => `${x(i)},${y(b[0])}`).reverse().join('L')}Z`
  const at = hover === null ? null : years[hover]
  return (
    <div className="stack">
      <div className="chart" ref={ref} style={{ minHeight: height }}>
        {width > 0 && <svg height={height} role="img" tabIndex={0} aria-label="What your net worth is made of, by age"
          onPointerMove={(e) => { const box = e.currentTarget.getBoundingClientRect(); setHover(Math.min(last, Math.max(0, Math.round(((e.clientX - box.left - left) / (right - left)) * last)))) }} onPointerLeave={() => setHover(null)} onBlur={() => setHover(null)}
          onKeyDown={(e) => { const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (by) { e.preventDefault(); setHover((h) => Math.min(last, Math.max(0, (h ?? -by) + by))) } }}>
          {y.ticks(4).map((t) => <g key={t}><line className="grid" x1={left} x2={right} y1={y(t)} y2={y(t)} /><text x={left - 10} y={y(t) + 4} textAnchor="end">{shortDollars(t)}</text></g>)}
          {layers.map((l) => <path key={l.key} d={shape(l.band)} fill={l.color} stroke="var(--surface)" strokeWidth={1} />)}
          <line className="zero" x1={left} x2={right} y1={y(0)} y2={y(0)} />
          {years.map((d, i) => (i === 0 || (d.age % 5 === 0 && i > 2)) && <text key={d.age} x={x(i)} y={height - 5} textAnchor="middle">{d.age}</text>)}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={10} y2={bottom} stroke="var(--ink)" pointerEvents="none" />}
        </svg>}
        {at && hover !== null && <Tip x={x(hover)} width={width} title={ageLabel(at)} rows={[...used.filter((p) => Math.abs(p.of(at.balances)) >= 1).toReversed().map((p) => ({ name: p.name, color: p.color, value: dollars(p.of(at.balances) * scale(at)) })), { name: 'Net worth', value: dollars(at.netWorth * scale(at)) }]} />}
      </div>
      <Legend items={used} />
    </div>
  )
}

const flows: { name: string; color: string; of: (y: PlanYear) => number }[] = [
  { name: 'Pay', color: 'var(--c1)', of: (y) => y.moneyIn.salary + y.moneyIn.partner + y.moneyIn.employerMatch },
  { name: 'Other money in', color: 'var(--c5)', of: (y) => y.moneyIn.other + y.moneyIn.socialSecurity + y.moneyIn.windfalls + y.moneyIn.homeSales },
  { name: 'Taken from savings', color: 'var(--c-other)', of: (y) => y.moneyIn.withdrawals },
  { name: 'Taxes', color: 'var(--c4)', of: (y) => -y.moneyOut.taxes },
  { name: 'Housing', color: 'var(--c2)', of: (y) => -y.moneyOut.rent - y.moneyOut.home },
  { name: 'Living, children, debts', color: 'var(--c3)', of: (y) => -y.moneyOut.living - y.moneyOut.children - y.moneyOut.debt - y.moneyOut.oneTime },
  { name: 'Saved', color: 'var(--c6)', of: (y) => -y.moneyOut.saved }
]

function Flow({ years, scale, onPick }: { years: PlanYear[]; scale: Scale; onPick: (age: number) => void }) {
  return (
    <div className="stack">
      <ColumnChart stacked height={300} ariaLabel="Money in above the line and money out below it, by age" labels={years.map((y) => String(y.age))} series={flows.map((f) => ({ name: f.name, color: f.color, values: years.map((y) => f.of(y) * scale(y)) }))}
        tipFormat={(v) => dollars(Math.abs(v))} tipTitle={(i) => ageLabel(years[i]!)} onPick={(i) => onPick(years[i]!.age)} />
      <div className="row spread wrap"><Legend items={flows} /><span className="small muted">Click a year to see its budget</span></div>
    </div>
  )
}

function Range({ years, range, scale }: { years: PlanYear[]; range: OutcomeRange | null; scale: Scale }) {
  if (!range || range.years.length !== years.length) return <div style={{ height: 300 }} />
  const pick = (key: 'p10' | 'p50' | 'p90') => range.years.map((r, i) => r[key] * scale(years[i]!))
  return (
    <div className="stack">
      <LineChart height={300} ariaLabel="Likely range of net worth by age" labels={years.map((y) => String(y.age))} fromZero tipTitle={(i) => ageLabel(years[i]!)}
        band={{ low: pick('p10'), high: pick('p90'), color: 'var(--c1)' }} tipFormat={dollars}
        series={[{ name: 'Middle market', color: 'var(--c1)', values: pick('p50') }, { name: 'Steady growth, as planned', color: 'var(--ink-3)', values: years.map((y) => y.netWorth * scale(y)), dashed: true }]}
        tipExtra={(i) => <div className="small muted">8 in 10 land between {shortDollars(pick('p10')[i]!)} and {shortDollars(pick('p90')[i]!)}</div>} />
      <p className="muted">Real markets rise and fall. This runs your plan through 500 made-up markets. The money lasts in {percent(range.successRate, 0)} of them, and 8 in 10 end inside the shaded band.</p>
    </div>
  )
}

function YearTable({ projection, scale, openAge, setOpenAge }: { projection: Projection; scale: Scale; openAge: number | null; setOpenAge: (age: number | null) => void }) {
  return (
    <div className="year-table">
      <table className="table">
        <thead><tr><th>Age</th><th>Year</th><th className="r">Money in</th><th className="r">Taxes</th><th className="r">Housing</th><th className="r">Living</th><th className="r">Other</th><th className="r">Saved</th><th className="r">Net worth</th></tr></thead>
        <tbody>
          <tr><td>Now</td><td colSpan={7} /><td className="r">{dollars(projection.startNetWorth)}</td></tr>
          {projection.years.map((y) => {
            const k = scale(y), open = openAge === y.age, earned = y.change.earned
            return (
              <Fragment key={y.age}>
                <tr className="click" data-open={open ? '' : undefined} onClick={() => setOpenAge(open ? null : y.age)}>
                  <td><button type="button" className="expand" aria-expanded={open} aria-label={`Age ${y.age} in detail`} ref={open ? scrollOnce : undefined}><ChevronRight size={15} />{y.age}</button></td>
                  <td><span className="row wrap when">{y.year}{y.events.map((e) => <span key={e.id} className="tag warn">{e.name}</span>)}{y.shortfall > 0 && <span className="tag bad">Short {shortDollars(y.shortfall * k)}</span>}</span></td>
                  <td className="r">{dollars(earned * k)}</td><td className="r">{dollars(y.moneyOut.taxes * k)}</td><td className="r">{dollars((y.moneyOut.rent + y.moneyOut.home) * k)}</td><td className="r">{dollars(y.moneyOut.living * k)}</td>
                  <td className="r">{dollars((y.moneyOut.children + y.moneyOut.debt + y.moneyOut.oneTime) * k)}</td><td className="r">{dollars((y.moneyOut.saved - y.moneyIn.withdrawals) * k)}</td><td className="r"><b>{dollars(y.netWorth * k)}</b></td>
                </tr>
                {open && <tr className="detail"><td colSpan={9}><YearDetail year={y} k={k} /></td></tr>}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
const scrollOnce = (node: HTMLElement | null) => { node?.scrollIntoView({ block: 'nearest' }) }

type Row = [name: string, value: number]
function YearDetail({ year: y, k }: { year: PlanYear; k: number }) {
  const { moneyIn, moneyOut, detail: d, balances: b } = y
  const list = (title: string, rows: Row[], total?: Row) => {
    const real = rows.filter(([, v]) => Math.abs(v * k) >= 0.5)
    return <div><h3>{title}</h3><dl>{real.map(([n, v]) => <div key={n}><dt>{n}</dt><dd>{dollars(v * k)}</dd></div>)}{real.length === 0 && <div><dt className="faint">Nothing</dt></div>}{total && <div className="total"><dt>{total[0]}</dt><dd>{dollars(total[1] * k)}</dd></div>}</dl></div>
  }
  const add = (o: object) => Object.values(o).reduce((sum: number, v: number) => sum + v, 0)
  return (
    <div className="year-detail">
      {list('Money in', [['Salary', moneyIn.salary], ['Partner salary', moneyIn.partner], ['Employer match', moneyIn.employerMatch], ['Other income', moneyIn.other], ['Social Security', moneyIn.socialSecurity], ['Windfalls', moneyIn.windfalls], ['Home sale, after the mortgage', moneyIn.homeSales],
        ['From cash', d.takenFrom.cash], ['From investments', d.takenFrom.taxable], ['From the 401(k)', d.takenFrom.pretax], ['From Roth', d.takenFrom.roth]], ['Total', add(moneyIn)])}
      {list('Money out', [['Living costs', moneyOut.living], ['Rent', moneyOut.rent], ['Mortgage interest', d.home.interest], ['Mortgage paid down', d.home.principal], ['Property tax', d.home.propertyTax], ['Upkeep and insurance', d.home.upkeep], ['Down payment', d.home.downPayment], ['Closing and selling costs', d.home.buyingAndSelling],
        ['Debt interest', d.debt.interest], ['Debts paid down', d.debt.principal], ['Children', moneyOut.children], ['One-time costs', moneyOut.oneTime], ['Saved', moneyOut.saved]], ['Total with taxes', add(moneyOut)])}
      {list('Taxes', [['Federal income tax', d.taxes.income], ['On investment gains', d.taxes.gains], ['Social Security and Medicare', d.taxes.payroll], ['State', d.taxes.state], ['Early withdrawal penalty', d.taxes.earlyWithdrawal]], ['Total', moneyOut.taxes])}
      {list('Saved to', [['Cash', d.savedTo.cash], ['Investments', d.savedTo.taxable], ['401(k)', d.savedTo.pretax], ['Employer match', d.savedTo.employerMatch], ['Roth', d.savedTo.roth]], ['Total', moneyOut.saved])}
      {list('Balances at year end', [['Cash', b.cash], ['Taxable investments', b.taxable], ['401(k) and similar', b.pretax], ['Roth', b.roth], ['Homes', b.homes], ['Other things you own', b.other], ['Mortgages', b.mortgages], ['Debts', b.debts]], ['Net worth', y.netWorth])}
      {list('Why net worth moved', [['Earned and received', y.change.earned], ['Spent for good', -y.change.spent], ['Investment growth', y.investmentGrowth], ['Homes and other things', y.change.assetGrowth]], ['Change', y.change.earned - y.change.spent + y.investmentGrowth + y.change.assetGrowth])}
    </div>
  )
}
