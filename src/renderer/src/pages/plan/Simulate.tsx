import { useEffect, useId, useRef, useState } from 'react'
import { line } from 'd3-shape'
import { Dices } from 'lucide-react'
import { Button, Legend, LineChart, Panel, Switch } from '@ui'
import type { Plan, Simulation, Uncertainty } from '@shared/plan'
import { JOB_LOSS, simulate, SPREAD } from '@shared/project'
import { dollars, percent, shortDollars } from '../../format'
import { scenarioColor } from './eventSpecs'

const RUNS = 1_000
const FIRST_SEED = 20_270_101

const kinds: { key: keyof Uncertainty; label: string; hint: (plan: Plan) => string }[] = [
  { key: 'markets', label: 'Markets', hint: (p) => `Returns swing by about ${percent(p.assumptions.investmentVolatility, 0)} a year` },
  { key: 'homes', label: 'Home values', hint: () => `Swing by about ${percent(SPREAD.homes, 0)} a year once you own one` },
  { key: 'pay', label: 'Raises', hint: () => `Pay drifts by about ${percent(SPREAD.pay, 0)} a year` },
  { key: 'costs', label: 'Living costs and rent', hint: () => `Drift by about ${percent(SPREAD.costs)} a year` },
  { key: 'jobLoss', label: 'Losing your job', hint: () => `A ${percent(JOB_LOSS.chance, 0)} chance each year of losing ${percent(JOB_LOSS.payLost, 0)} of that year's salary` }
]

interface Outcome { id: string; name: string; color: string; result: Simulation }
interface Finished { plan: Plan; vary: Uncertainty; outcomes: Outcome[] }

/** Runs the plan and every what-if through the same made-up futures. */
export function Simulate({ plan, inToday }: { plan: Plan; inToday: boolean }) {
  const [vary, setVary] = useState<Uncertainty>({ markets: true, homes: true, pay: true, costs: true, jobLoss: true })
  const [finished, setFinished] = useState<Finished | null>(null)
  const [running, setRunning] = useState<string | null>(null)
  const [pickedId, setPickedId] = useState('plan')
  const runCount = useRef(0), mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  const run = async () => {
    const seed = FIRST_SEED + runCount.current++
    const outcomes: Outcome[] = []
    for (const o of [{ id: 'plan', name: 'Your plan', color: 'var(--c2)' }, ...plan.scenarios.map((s, i) => ({ id: s.id, name: s.name, color: scenarioColor(i) }))]) {
      setRunning(o.name)
      // Lets the screen draw between scenarios.
      await new Promise((resolve) => setTimeout(resolve, 20))
      if (!mounted.current) return
      outcomes.push({ ...o, result: simulate(plan, o.id === 'plan' ? null : o.id, { runs: RUNS, seed, vary }) })
    }
    setFinished({ plan, vary, outcomes })
    setRunning(null)
  }
  const picked = finished?.outcomes.find((o) => o.id === pickedId) ?? finished?.outcomes[0]
  const stale = finished !== null && (finished.plan !== plan || finished.vary !== vary)
  const nothingVaries = !Object.values(vary).some(Boolean)

  return (
    <Panel title="Simulate your future" className="simulate" actions={<Button look="primary" disabled={running !== null || nothingVaries} onClick={() => void run()}><Dices size={16} />{running !== null ? 'Simulating' : finished ? 'Run again' : `Run ${RUNS.toLocaleString('en-US')} futures`}</Button>}>
      <div className="stack">
        <p className="muted">Your plan assumes every year goes as expected. This plays it out in {RUNS.toLocaleString('en-US')} made-up futures, along with each of your what-ifs. Pick what can go differently.</p>
        <div className="varies">{kinds.map((k) => <label key={k.key} className="row check"><Switch label={k.label} checked={vary[k.key]} onChange={(on) => setVary((v) => ({ ...v, [k.key]: on }))} /><span>{k.label}<span className="hint">{k.hint(plan)}</span></span></label>)}</div>
        <div aria-live="polite">
          {running !== null && <p className="muted">Simulating {running}</p>}
          {stale && running === null && <div className="notice">You changed something since this run. Run it again to see the difference.</div>}
        </div>
        {finished && picked && <>
          <Futures outcome={picked} inToday={inToday} />
          <Comparison outcomes={finished.outcomes} pickedId={picked.id} onPick={setPickedId} inToday={inToday} />
        </>}
      </div>
    </Panel>
  )
}

function Futures({ outcome: { name, color, result }, inToday }: { outcome: Outcome; inToday: boolean }) {
  const clip = useId()
  const { years, samples } = result
  const values = (key: 'p10' | 'p50' | 'p90') => years.map((y) => y[key] * (inToday ? y.toToday : 1))
  const low = values('p10'), high = values('p90')
  const lasts = Math.round(result.successRate * 100)
  return (
    <>
      <p className="verdict"><b>{name}</b>: the money lasts to {years.at(-1)!.age} in <b>{lasts} of 100</b> futures.{result.runsOutAt !== null && ` When it runs out, that is usually around age ${result.runsOutAt}.`}
        {result.missed.map((m) => ` ${m.name} is out of reach in ${m.share < 0.01 ? 'fewer than 1' : Math.round(m.share * 100)} of 100.`)}</p>
      <LineChart height={320} ariaLabel={`Net worth by age in simulated futures, ${name}`} labels={years.map((y) => String(y.age))} fromZero tipFormat={dollars} tipTitle={(i) => `Age ${years[i]!.age}, ${years[i]!.year}`}
        band={{ low, high, color }} series={[{ name: 'Middle future', color, values: values('p50') }]}
        tipExtra={(i) => <div className="small muted">8 in 10 land between {shortDollars(low[i]!)} and {shortDollars(high[i]!)}</div>}
        overlay={(g) => {
          const path = line<number>().x((_, i) => g.x(i)).y((v, i) => g.y(v * (inToday ? years[i]!.toToday : 1)))
          return <g pointerEvents="none"><clipPath id={clip}><rect x={g.left} y={g.top} width={g.right - g.left} height={g.bottom - g.top} /></clipPath>
            <g clipPath={`url(#${clip})`}>{samples.map((s, i) => <path key={i} d={path(s) ?? ''} fill="none" stroke={color} strokeWidth={1} opacity={0.2} />)}</g></g>
        }} />
      <Legend items={[{ name: 'Middle future', color, line: true }, { name: '8 in 10 futures', color: `color-mix(in oklab, ${color} 22%, transparent)` }, { name: `${samples.length} of the futures`, color: `color-mix(in oklab, ${color} 45%, transparent)`, line: true }]} />
    </>
  )
}

function Comparison({ outcomes, pickedId, onPick, inToday }: { outcomes: Outcome[]; pickedId: string; onPick: (id: string) => void; inToday: boolean }) {
  return (
    <div className="year-table">
      <table className="table">
        <thead><tr><th>Net worth at the end</th><th className="r">Money lasts</th><th className="r">Bad luck, 1 in 10</th><th className="r">Middle</th><th className="r">Good luck, 1 in 10</th></tr></thead>
        <tbody>{outcomes.map(({ id, name, color, result }) => {
          const end = result.years.at(-1)!, k = inToday ? end.toToday : 1
          return <tr key={id} className="click" aria-current={id === pickedId || undefined} onClick={() => onPick(id)}>
            <td><button type="button" className="expand" aria-pressed={id === pickedId}><i className="swatch" style={{ background: color }} />{name}</button></td>
            <td className="r">{percent(result.successRate, 0)}</td><td className="r">{shortDollars(end.p10 * k)}</td><td className="r"><b>{shortDollars(end.p50 * k)}</b></td><td className="r">{shortDollars(end.p90 * k)}</td>
          </tr>
        })}</tbody>
      </table>
      <p className="small muted">Every row lives through the same futures, so the differences come from your choices. The number at the top of the page changes only the markets, so it can differ.</p>
    </div>
  )
}
