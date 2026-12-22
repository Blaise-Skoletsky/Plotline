import { useMemo, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { Button, Dialog, Field, NumberInput, Panel, Switch } from '@ui'
import type { Plan, PlanEvent } from '@shared/plan'
import { loanCost, project, WHAT_IF_EVENT } from '@shared/project'
import { dollars } from '../../format'
import { describeEvent, payables, specOf, type EventField, type EventOf } from './eventSpecs'
import { Lever } from './Levers'
import type { Change } from './usePlanEditor'

const replaceEvent = (plan: Plan, event: PlanEvent): Plan => ({ ...plan, events: plan.events.map((e) => (e.id === event.id ? event : e)) })
export const removeEvent = (plan: Plan, id: string): Plan => ({
  ...plan, events: plan.events.filter((e) => e.id !== id),
  scenarios: plan.scenarios.map((s) => { const { [id]: _gone, ...events } = s.events; return { ...s, events } })
})
/** Moves an event. A home keeps the number of years until it is sold. */
export function moveEvent(plan: Plan, id: string, age: number): Plan {
  const event = plan.events.find((e) => e.id === id)
  if (!event || event.age === age) return plan
  const by = age - event.age
  return replaceEvent(plan, event.type === 'buyHome' && event.sellAge !== null ? { ...event, age, sellAge: Math.min(120, event.sellAge + by) } : { ...event, age })
}

/** Every field of an event. Edits apply at once. */
export function EventFields({ plan, event, scenarioId, change }: { plan: Plan; event: PlanEvent; scenarioId: string | null; change: Change }) {
  const spec = specOf(event.type)
  const values = event as unknown as Record<string, unknown>
  const set = (key: string, value: unknown) => change((p) => { const now = p.events.find((e) => e.id === event.id); return now ? replaceEvent(p, { ...now, [key]: value } as PlanEvent) : p }, `event:${event.id}:${key}`)
  const lowestAge = event.type === 'child' ? Math.max(0, plan.startAge - 30) : plan.startAge
  return (
    <>
      {spec.about && <p className="muted small">{spec.about}</p>}
      <div className="event-fields">
        <Field label="Name"><input className="input" value={event.name} maxLength={60} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label={spec.ageLabel ?? 'Your age'} hint={`In ${plan.startYear + event.age - plan.startAge}`}>
          <NumberInput value={event.age} min={lowestAge} max={plan.assumptions.endAge} onChange={(v) => change((p) => moveEvent(p, event.id, Math.round(v)), `event:${event.id}:age`)} />
        </Field>
        {spec.fields.map((f) => <EventInput key={f.key} field={f} plan={plan} value={values[f.key]} onChange={(v) => set(f.key, v)} />)}
      </div>
      {event.type === 'buyHome' && <HomeCost plan={plan} event={event} />}
      {event.type === 'payOffDebt' && <InterestSaved plan={plan} event={event} scenarioId={scenarioId} />}
    </>
  )
}

function EventInput({ field, plan, value, onChange }: { field: EventField; plan: Plan; value: unknown; onChange: (value: unknown) => void }) {
  if (field.unit === 'yesNo') return <label className="row check"><Switch label={field.label} checked={value === true} onChange={onChange} /><span>{field.label}{field.hint && <span className="hint">{field.hint}</span>}</span></label>
  const hint = field.hint
  if (field.unit === 'payable') {
    const options = payables(plan)
    return <Field label={field.label} hint={options.length ? hint : 'This plan has no debts or mortgages.'}><select className="input" value={String(value)} onChange={(e) => onChange(e.target.value)}>
      {!options.some((o) => o.id === value) && <option value={String(value)}>Pick one</option>}{options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
  }
  if (field.unit === 'untilAge') {
    const age = typeof value === 'number' ? value : null
    return <Field label={field.label} hint={hint}><span className="row until">
      <select className="input" aria-label={field.label} value={age === null ? 'none' : 'age'} onChange={(e) => onChange(e.target.value === 'none' ? null : Math.min(plan.assumptions.endAge, plan.startAge + 20))}><option value="none">{field.none}</option><option value="age">At an age</option></select>
      {age !== null && <NumberInput label={`${field.label}, age`} value={age} min={plan.startAge} max={120} onChange={(v) => onChange(Math.round(v))} />}</span></Field>
  }
  const whole = field.unit === 'plain'
  const canBeNegative = field.key === 'monthly' || field.key === 'growth' || field.key === 'appreciation'
  const most = { years: 40, termYears: 50, recoveryYears: 20, untilAge: 30, collegeYears: 8, partnerRetireAge: 120, downPayment: 1, investShare: 1, drop: 0.95 }[field.key]
  const least = field.key === 'years' || field.key === 'termYears' || field.key === 'untilAge' ? 1 : canBeNegative ? undefined : 0
  return <Field label={field.label} hint={hint}><NumberInput value={typeof value === 'number' ? value : null} unit={field.unit === 'plain' ? 'plain' : field.unit} {...(least !== undefined && { min: least })} {...(most !== undefined && { max: most })} onChange={(v) => onChange(whole ? Math.round(v) : v)} /></Field>
}

function HomeCost({ plan, event }: { plan: Plan; event: EventOf<'buyHome'> }) {
  const price = event.price * (1 + plan.assumptions.inflation) ** Math.max(0, event.age - plan.startAge)
  const loan = loanCost(price * (1 - event.downPayment), event.mortgageRate, event.termYears, event.extraMonthly)
  const upFront = price * (event.downPayment + event.closingCosts)
  return (
    <dl className="facts">
      <div><dt>Mortgage a month</dt><dd>{dollars(loan.payment + event.extraMonthly)}</dd></div>
      <div><dt>Interest over {loan.years} years</dt><dd>{dollars(loan.interest)}</dd></div>
      <div><dt>Due when you buy</dt><dd>{dollars(upFront)}</dd></div>
      <p className="small muted">With inflation the price is {dollars(price)} by age {event.age}. These are dollars of that year.</p>
    </dl>
  )
}

function InterestSaved({ plan, event, scenarioId }: { plan: Plan; event: EventOf<'payOffDebt'>; scenarioId: string | null }) {
  const saved = useMemo(() => {
    const interest = (on: boolean) => project({ ...replaceEvent(plan, { ...event, enabled: on }), scenarios: plan.scenarios.map((s) => { const { [event.id]: _own, ...events } = s.events; return { ...s, events } }) }, scenarioId)
    const paid = interest(true)
    return { amount: interest(false).summary.lifetimeInterest - paid.summary.lifetimeInterest, short: paid.years.flatMap((y) => y.notAffordable).find((n) => n.id === event.id)?.short ?? null }
  }, [plan, event, scenarioId])
  if (saved.short !== null) return <div className="notice">You are {dollars(saved.short)} short of paying this off at {event.age}, so it does not happen.</div>
  return <dl className="facts"><div><dt>Interest saved</dt><dd>{dollars(saved.amount)}</dd></div>{saved.amount < 1 && <p className="small muted">Nothing is owed on this at age {event.age}.</p>}</dl>
}

export function EventDrawer({ plan, event, scenarioId, change, onClose }: { plan: Plan; event: PlanEvent; scenarioId: string | null; change: Change; onClose: () => void }) {
  return (
    <Dialog shape="drawer" title={specOf(event.type).label} onClose={onClose}>
      <EventFields plan={plan} event={event} scenarioId={scenarioId} change={change} />
      <div className="dialog-foot">
        <Button look="danger" style={{ marginRight: 'auto' }} onClick={() => { change((p) => removeEvent(p, event.id)); onClose() }}><Trash2 size={16} />Delete</Button>
        <Button look="primary" onClick={onClose}>Done</Button>
      </div>
    </Dialog>
  )
}

export function RetirementDrawer({ plan, change, onClose }: { plan: Plan; change: Change; onClose: () => void }) {
  const set = (key: 'retirementAge' | 'retirementSpendingShare') => (value: number) => change((p) => ({ ...p, assumptions: { ...p.assumptions, [key]: value } }), `lever:${key}`)
  return (
    <Dialog shape="drawer" title="Retirement" onClose={onClose}>
      <Lever name="retirementAge" value={plan.assumptions.retirementAge} onChange={set('retirementAge')} />
      <Lever name="retirementSpendingShare" value={plan.assumptions.retirementSpendingShare} onChange={set('retirementSpendingShare')} />
      <div className="dialog-foot"><Button look="primary" onClick={onClose}>Done</Button></div>
    </Dialog>
  )
}

export function EventList({ plan, change, onOpen, add }: { plan: Plan; change: Change; onOpen: (id: string) => void; add: ReactNode }) {
  const used = new Set(plan.scenarios.flatMap((s) => Object.keys(s.events)))
  const events = plan.events.filter((e) => e.enabled || !(e.id.startsWith(WHAT_IF_EVENT) && used.has(e.id))).toSorted((a, b) => a.age - b.age)
  return (
    <Panel title="Life events" actions={add}>
      {events.length === 0 ? <p className="muted">Add a home, a child, a new job or anything else with a date.</p> : (
        <ul className="event-list">
          {events.map((e) => {
            const Icon = specOf(e.type).icon
            return <li key={e.id} data-off={e.enabled ? undefined : ''}>
              <button type="button" onClick={() => onOpen(e.id)}><Icon size={17} /><span className="grow"><b className="truncate">{e.name}</b><span className="small muted">{describeEvent(e)}</span></span><span className="num">{e.age}</span></button>
              <Switch label={`Count ${e.name}`} checked={e.enabled} onChange={(enabled) => change((p) => replaceEvent(p, { ...e, enabled }))} />
            </li>
          })}
        </ul>
      )}
    </Panel>
  )
}
