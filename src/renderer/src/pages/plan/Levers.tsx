import { useId, useRef } from 'react'
import { X } from 'lucide-react'
import { Button, Field, NumberInput, Panel } from '@ui'
import type { Assumptions, Plan, PlanStart } from '@shared/plan'
import { filingStatuses, levers, mainLevers, moreLevers, type NumberKey } from './leverSpecs'
import type { Change } from './usePlanEditor'

const roomFor = (value: number, max: number) => { let top = max; while (value > top) top *= 2; return top }

/** A slider and a number box for the same assumption. The box accepts numbers past the end of the slider. */
export function Lever({ name, value, onChange, planValue, onReset }: { name: NumberKey; value: number; onChange: (value: number) => void; planValue?: string; onReset?: () => void }) {
  const spec = levers[name], id = useId()
  const top = useRef(roomFor(value, spec.max))
  top.current = Math.max(top.current, roomFor(value, spec.max))
  const isAge = name === 'retirementAge' || name === 'endAge'
  return (
    <div className="lever">
      <label htmlFor={id}>{spec.label}</label>
      <NumberInput id={id} value={value} unit={spec.unit} min={0} {...(isAge && { max: 120 })} onChange={(v) => onChange(isAge ? Math.round(v) : v)} />
      <input type="range" className="slider" aria-label={`${spec.label} slider`} min={Math.min(spec.min, value)} max={top.current} step={spec.step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {onReset && <Button look="quiet" size="sm" icon aria-label={`Use the plan's value for ${spec.label}`} onClick={onReset}><X size={15} /></Button>}
      {(planValue ?? spec.hint) && <span className="hint">{planValue ?? spec.hint}</span>}
    </div>
  )
}

export function Levers({ plan, accounts, change }: { plan: Plan; accounts: PlanStart; change: Change }) {
  const a = plan.assumptions
  const set = <K extends keyof Assumptions>(key: K, value: Assumptions[K]) => change((p) => ({ ...p, assumptions: { ...p.assumptions, [key]: value } }), `lever:${key}`)
  const lever = (key: NumberKey) => <Lever key={key} name={key} value={a[key]} onChange={(v) => set(key, v)} />
  return (
    <Panel title="What you expect" actions={<span className="small muted">Type amounts in today's dollars</span>}>
      <div className="lever-groups">
        {mainLevers.map((g) => <fieldset key={g.title}><legend>{g.title}</legend>{g.keys.map(lever)}</fieldset>)}
      </div>
      <details className="more">
        <summary>All assumptions</summary>
        <div className="lever-groups">
          <fieldset><legend>Later life and saving</legend>{moreLevers.slice(0, 4).map(lever)}</fieldset>
          <fieldset><legend>Markets and taxes</legend>{moreLevers.slice(4).map(lever)}
            <Field label="Filing status"><select className="input" value={a.filingStatus} onChange={(e) => { const next = filingStatuses.find((f) => f.value === e.target.value); if (next) set('filingStatus', next.value) }}>{filingStatuses.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}</select></Field>
          </fieldset>
          <StartingPoint plan={plan} accounts={accounts} change={change} />
        </div>
      </details>
    </Panel>
  )
}

const balances = [['cash', 'Cash'], ['taxable', 'Taxable investments'], ['taxableBasis', 'What those cost'], ['pretax', '401(k) and similar'], ['roth', 'Roth'], ['otherAssets', 'Home, car and other']] as const

/** Typing a balance keeps the rest as shown and stops the plan from following the accounts. */
function StartingPoint({ plan, accounts, change }: { plan: Plan; accounts: PlanStart; change: Change }) {
  const { start, startYear, startAge, followsAccounts } = plan
  const type = (edit: (start: PlanStart) => PlanStart, key: string) => change((p) => ({ ...p, startYear, startAge, followsAccounts: false, start: edit(p.followsAccounts ? start : p.start) }), `start:${key}`)
  return (
    <fieldset className="starting">
      <legend>Where you start in {plan.startYear}</legend>
      <div className="lever"><label htmlFor="plan-start-age">Your age</label>
        <NumberInput id="plan-start-age" value={plan.startAge} min={0} max={plan.assumptions.endAge - 1} onChange={(v) => change((p) => ({ ...p, startYear, startAge: Math.round(v) }), 'start:age')} /></div>
      {balances.map(([key, label]) => (
        <div className="lever" key={key}><label htmlFor={`plan-${key}`}>{label}</label>
          <NumberInput id={`plan-${key}`} unit="dollars" min={0} value={start[key]} onChange={(v) => type((s) => ({ ...s, [key]: v }), key)} /></div>
      ))}
      {start.debts.map((d) => (
        <div className="lever" key={d.id}><label htmlFor={`plan-${d.id}`}>{d.name}, owed</label>
          <NumberInput id={`plan-${d.id}`} unit="dollars" min={0} value={d.balance} onChange={(v) => type((s) => ({ ...s, debts: s.debts.map((o) => (o.id === d.id ? { ...o, balance: v } : o)) }), d.id)} /></div>
      ))}
      {followsAccounts
        ? <p className="small muted">These come from your accounts and change when they do. Type over one to use your own numbers instead.</p>
        : <Button size="sm" onClick={() => change((p) => ({ ...p, followsAccounts: true, start: accounts }))}>Start from my accounts again</Button>}
    </fieldset>
  )
}
