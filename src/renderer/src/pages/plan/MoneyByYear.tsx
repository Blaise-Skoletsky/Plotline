import { useState, type PointerEvent, type ReactNode } from 'react'
import { Panel, Segmented, useWidth } from '@ui'
import type { PlanYear } from '@shared/plan'
import { newSavings } from '@shared/project'
import { dollars, shortDollars } from '../../format'

interface Flow { name: string; of: (y: PlanYear) => number; note?: (y: PlanYear, show: (value: number) => string) => string }
interface Group { title: string; color: string; flows: Flow[] }

const list = (parts: [name: string, value: number][], show: (value: number) => string) => parts.filter(([, v]) => v >= 1).map(([name, v]) => `${show(v)} ${name}`).join(', ')

const total = (parts: Record<string, number>) => Object.values(parts).reduce((sum, v) => sum + v, 0)

const groups: Group[] = [
  { title: 'Money in', color: 'var(--c1)', flows: [
    { name: 'Paycheck, after tax', of: (y) => y.detail.paycheck.takeHome, note: ({ detail: { paycheck: p } }, show) => (p.gross > 0 ? `${show(p.gross)} salary, less ${list([['tax', p.tax], ['to the 401(k)', p.pretax]], show)}` : '') },
    { name: 'Social Security', of: (y) => y.moneyIn.socialSecurity },
    { name: 'Other income', of: (y) => y.moneyIn.other },
    { name: 'Inheritance and other windfalls', of: (y) => y.moneyIn.windfalls },
    { name: 'Home sale', of: (y) => y.moneyIn.homeSales },
    { name: 'Taken from savings', of: (y) => total(newSavings(y).taken), note: (y, show) => { const t = newSavings(y).taken; return list([['cash', t.cash], ['investments', t.taxable], ['401(k)', t.pretax], ['Roth', t.roth]], show) } }
  ] },
  { title: 'Money out', color: 'var(--c2)', flows: [
    { name: 'All spending', of: ({ moneyOut: o, detail: { home } }) => o.living + o.rent + o.home - home.downPayment + o.debt + o.children + o.oneTime, note: () => 'Everything below except taxes and down payments' },
    { name: 'Living costs', of: (y) => y.moneyOut.living },
    { name: 'Rent', of: (y) => y.moneyOut.rent },
    { name: 'Mortgage', of: (y) => y.detail.home.interest + y.detail.home.principal, note: ({ detail: { home } }, show) => list([['interest', home.interest], ['paid off the loan', home.principal]], show) },
    { name: 'Property tax, insurance and upkeep', of: (y) => y.detail.home.propertyTax + y.detail.home.upkeep },
    { name: 'Down payment', of: (y) => y.detail.home.downPayment },
    { name: 'Closing and selling costs', of: (y) => y.detail.home.buyingAndSelling },
    { name: 'Debt payments', of: (y) => y.moneyOut.debt, note: ({ detail: { debt } }, show) => list([['interest', debt.interest], ['paid off', debt.principal]], show) },
    { name: 'Children', of: (y) => y.moneyOut.children },
    { name: 'One-time costs', of: (y) => y.moneyOut.oneTime },
    { name: 'Taxes', of: (y) => y.moneyOut.taxes, note: ({ detail: { taxes: t } }, show) => list([['federal', t.income + t.gains], ['Social Security and Medicare', t.payroll], ['state', t.state], ['penalty', t.earlyWithdrawal]], show) }
  ] },
  { title: 'Put away', color: 'var(--c6)', flows: [
    { name: 'Invested', of: (y) => total(newSavings(y).invested), note: (y, show) => { const s = newSavings(y).invested; return list([['401(k)', s.pretax], ['employer match', s.employerMatch], ['Roth', s.roth], ['other investments', s.taxable]], show) } },
    { name: 'Added to cash', of: (y) => newSavings(y).cash }
  ] }
]

/** One small chart for every kind of money, all showing the same year. Pointing at a bar reads that one. The year only changes with the slider or a click. */
export function MoneyByYear({ years, inToday, dollarsSwitch }: { years: PlanYear[]; inToday: boolean; dollarsSwitch: ReactNode }) {
  const [per, setPer] = useState<'year' | 'month'>('year')
  const [picked, setPicked] = useState<number | null>(null)
  const first = years[0]!, last = years.at(-1)!
  const age = Math.min(last.age, Math.max(first.age, picked ?? first.age))
  const at = years[age - first.age] ?? first
  const scale = (y: PlanYear) => (inToday ? y.toToday : 1) / (per === 'month' ? 12 : 1)
  return (
    <Panel className="by-year" title="Your money each year" actions={<>{dollarsSwitch}<Segmented label="Amounts" value={per} options={[{ value: 'year', label: 'Per year' }, { value: 'month', label: 'Per month' }]} onChange={setPer} /></>}>
      <div className="year-pick">
        <label htmlFor="money-age"><b>Age {at.age}</b> <span className="muted">in {at.year}</span></label>
        <input id="money-age" type="range" className="slider" min={first.age} max={last.age} value={age} onChange={(e) => setPicked(Number(e.target.value))} />
      </div>
      <p className="small muted">Drag to another age, or click a bar in any chart.</p>
      {groups.map((group) => {
        const flows = group.flows.filter((f) => years.some((y) => f.of(y) >= 1))
        return flows.length > 0 && (
          <section key={group.title}>
            <h3>{group.title}</h3>
            <div className="flow-cards">
              {flows.map((f) => (
                <div className="flow-card" key={f.name}>
                  <span className="name">{f.name}</span>
                  <b className={`num ${f.of(at) < 1 ? 'none' : ''}`}>{dollars(f.of(at) * scale(at))}</b>
                  <Bars label={f.name} years={years} values={years.map((y) => f.of(y) * scale(y))} color={group.color} at={age - first.age} onPick={(i) => setPicked(first.age + i)} />
                  <span className="small muted note">{f.of(at) >= 1 && f.note?.(at, (v) => shortDollars(v * scale(at)))}</span>
                </div>
              ))}
            </div>
          </section>
        )
      })}
      <p className="small muted">{inToday ? "In today's dollars, so an amount that only keeps up with prices stays level. Choose Future dollars to see the amounts you would really be paid and pay." : 'In the dollars of each year, so rising prices are included.'}</p>
    </Panel>
  )
}

const HEIGHT = 92, TOP = 16, BOTTOM = 18

function Bars({ label, years, values, color, at, onPick }: { label: string; years: PlanYear[]; values: number[]; color: string; at: number; onPick: (index: number) => void }) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState<number | null>(null)
  const most = Math.max(1, ...values), floor = HEIGHT - BOTTOM
  const slot = width / values.length, bar = Math.max(1, slot - (slot > 4 ? 2 : 1))
  const x = (i: number) => i * slot
  const barAt = (e: PointerEvent<SVGSVGElement>) => Math.min(values.length - 1, Math.max(0, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / slot)))
  return (
    <div ref={ref} style={{ height: HEIGHT, overflow: 'hidden' }}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} role="img" aria-label={`${label} from age ${years[0]!.age} to ${years.at(-1)!.age}, at most ${dollars(most)}`}
          onPointerMove={(e) => { const i = barAt(e); setHover(i); if (e.buttons === 1) onPick(i) }} onPointerLeave={() => setHover(null)} onPointerDown={(e) => { if (e.button === 0) onPick(barAt(e)) }}>
          <line className="grid" x1={0} x2={width} y1={TOP} y2={TOP} />
          {hover === null ? <text x={width} y={TOP - 4} textAnchor="end">{shortDollars(most)}</text> : <text className="reading" x={width} y={TOP - 4} textAnchor="end">{dollars(values[hover] ?? 0)} at {years[hover]?.age}</text>}
          {values.map((v, i) => { const h = Math.max(0, v / most) * (floor - TOP); return h > 0 && <rect key={i} x={x(i)} y={floor - h} width={bar} height={h} rx={Math.min(1.5, bar / 3)} fill={color} opacity={i === at || i === hover ? 1 : .5} /> })}
          <line className="zero" x1={0} x2={width} y1={floor} y2={floor} />
          <path className="here" d={`M${Math.min(width - 4, Math.max(4, x(at) + bar / 2)) - 4},${floor + 7}l4,-5l4,5z`} />
          <text x={0} y={HEIGHT - 2} opacity={x(at) < 24 ? 0 : 1}>{years[0]!.age}</text><text x={width} y={HEIGHT - 2} textAnchor="end" opacity={x(at) > width - 28 ? 0 : 1}>{years.at(-1)!.age}</text>
        </svg>
      )}
    </div>
  )
}
