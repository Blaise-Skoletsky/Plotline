import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Plus, Redo2, Undo2 } from 'lucide-react'
import { ErrorNote, Segmented } from '@ui'
import type { OutcomeRange, Plan, PlanStart, Projection } from '@shared/plan'
import { outcomeRange, planFromToday, project } from '@shared/project'
import { dollars, shortDollars, today } from '../../format'
import { createEvent, eventTypes, scenarioColor, specOf } from './eventSpecs'
import { EventDrawer, EventList, moveEvent, RetirementDrawer } from './EventEditor'
import { Levers } from './Levers'
import { LifeLine, MiniLine, RETIREMENT, type ShownLine } from './LifeLine'
import { Menu, MenuItem } from './Menu'
import { MoneyByYear } from './MoneyByYear'
import { usePlanEditor, type Change } from './usePlanEditor'
import { Simulate } from './Simulate'
import { Views } from './Views'
import { WhatIfs, type WhatIf } from './WhatIfs'
import './plan.css'

const DOLLARS_KEY = 'plan.dollars'
const RUNS = { runs: 500, seed: 20_270_101 }
/** 500 runs take tens of milliseconds, so they wait until the plan stops changing. */
const SETTLE = 160

function useOutcomes(plan: Plan): OutcomeRange | null {
  const [outcomes, setOutcomes] = useState<OutcomeRange | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setOutcomes(outcomeRange(plan, null, RUNS)), SETTLE)
    return () => clearTimeout(timer)
  }, [plan])
  return outcomes
}

export function Planner({ saved, accounts, menu }: { saved: Plan; accounts: PlanStart; menu: (plan: Plan, change: Change) => ReactNode }) {
  const { plan: edited, change, undo, redo, canUndo, canRedo, error } = usePlanEditor(saved)
  const plan = useMemo(() => planFromToday(edited, accounts, today()), [edited, accounts])
  const [dollarsOf, setDollarsOf] = useState<'today' | 'future'>(() => (localStorage.getItem(DOLLARS_KEY) === 'future' ? 'future' : 'today'))
  const [openId, setOpenId] = useState<string | null>(null)
  const inToday = dollarsOf === 'today'
  const stage = useRef<HTMLDivElement>(null)

  const base = useMemo(() => project(plan, null), [plan])
  const items = useMemo(() => plan.scenarios.map((scenario, i): WhatIf => ({ scenario, color: scenarioColor(i), projection: project(plan, scenario.id) })), [plan])
  const lines = useMemo(() => items.filter((i) => i.scenario.shown).map((i): ShownLine => ({ id: i.scenario.id, name: i.scenario.name, color: `color-mix(in oklab, ${i.color} 62%, white)`, projection: i.projection, ownEvents: plan.events.filter((e) => !e.enabled && i.scenario.events[e.id]) })), [items, plan.events])
  const outcomes = useOutcomes(plan)
  const settled = useDeferredValue(base)

  const openEvent = plan.events.find((e) => e.id === openId)
  const ownerScenario = openEvent && !openEvent.enabled ? (plan.scenarios.find((s) => s.events[openEvent.id])?.id ?? null) : null
  const dollarsSwitch = <Segmented label="Dollars" value={dollarsOf} options={[{ value: 'today', label: "Today's dollars" }, { value: 'future', label: 'Future dollars' }]} onChange={(v) => { setDollarsOf(v); localStorage.setItem(DOLLARS_KEY, v) }} />
  const addEvent = (look: 'onDark' | 'plain') => (
    <Menu look={look} label={<><Plus size={16} />Add event</>} name="Add an event" wide>
      {eventTypes.map((type) => { const { icon: Icon, label } = specOf(type); return <MenuItem key={type} onPick={() => { const event = createEvent(plan, type, { enabled: true }); change((p) => ({ ...p, events: [...p.events, event] })); setOpenId(event.id) }}><Icon size={16} /><span>{label}</span></MenuItem> })}
    </Menu>
  )

  return (
    <div className="plan">
      <header className="plan-head">
        <div className="plan-width">
          <div className="plan-bar">
            {menu(edited, change)}
            <button type="button" className="btn on-dark icon" aria-label="Undo" disabled={!canUndo} onClick={undo}><Undo2 size={17} /></button>
            <button type="button" className="btn on-dark icon" aria-label="Redo" disabled={!canRedo} onClick={redo}><Redo2 size={17} /></button>
            {dollarsSwitch}
            {addEvent('onDark')}
          </div>
          <Summary plan={plan} base={base} outcomes={outcomes} inToday={inToday} />
        </div>
      </header>
      <div className="plan-live">
        <Pinned watch={stage} plan={plan} base={base} lines={lines} inToday={inToday} />
        <div className="plan-stage" ref={stage}>
          <div className="plan-width"><LifeLine plan={plan} base={base} lines={lines} inToday={inToday} height={290} onOpen={setOpenId}
            onMove={(id, age, key) => change((p) => (id === RETIREMENT ? { ...p, assumptions: { ...p.assumptions, retirementAge: age } } : moveEvent(p, id, age)), key)} /></div>
        </div>
        <div className="plan-width plan-body">
          <ErrorNote error={error} />
          <WhatIfs plan={plan} base={base} items={items} inToday={inToday} change={change} />
          <Levers plan={plan} accounts={accounts} change={change} />
        </div>
      </div>
      <div className="plan-width plan-body">
        <MoneyByYear years={settled.years} inToday={inToday} dollarsSwitch={dollarsSwitch} />
        <EventList plan={plan} change={change} onOpen={setOpenId} add={addEvent('plain')} />
        <Simulate plan={plan} inToday={inToday} />
        <Views projection={settled} inToday={inToday} />
        <p className="small muted">This is an estimate. It uses the 2026 and 2027 federal tax tables, raised with inflation after that, and it cannot know what markets or laws will do.</p>
      </div>
      {openId === RETIREMENT && <RetirementDrawer plan={plan} change={change} onClose={() => setOpenId(null)} />}
      {openEvent && <EventDrawer key={openEvent.id} plan={plan} event={openEvent} scenarioId={ownerScenario} change={change} onClose={() => setOpenId(null)} />}
    </div>
  )
}

function Pinned({ watch, plan, base, lines, inToday }: { watch: RefObject<HTMLDivElement | null>; plan: Plan; base: Projection; lines: ShownLine[]; inToday: boolean }) {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setOn(!!entry && !entry.isIntersecting && entry.boundingClientRect.top < 0), { rootMargin: '-120px 0px 0px' })
    observer.observe(watch.current!)
    return () => observer.disconnect()
  }, [watch])
  const last = base.years.at(-1)!, retirement = base.years.find((y) => y.age >= plan.assumptions.retirementAge) ?? last
  const { runsOutAt } = base.summary
  const worth = (y: typeof last) => shortDollars(y.netWorth * (inToday ? y.toToday : 1))
  return (
    <div className="plan-pinned" data-on={on ? '' : undefined} aria-hidden>
      <div><div className="plan-width">
        <p>Retire at {retirement.age}<br /><b>{worth(retirement)}</b></p>
        <MiniLine base={base} lines={lines} inToday={inToday} />
        <p>{runsOutAt === null ? <>At {last.age}<br /><b>{worth(last)}</b></> : <>Money runs out<br /><b>at {runsOutAt}</b></>}</p>
      </div></div>
    </div>
  )
}

function Summary({ plan, base, outcomes, inToday }: { plan: Plan; base: Projection; outcomes: OutcomeRange | null; inToday: boolean }) {
  const { summary, years } = base
  const last = years.at(-1)!
  const retirement = years.find((y) => y.age >= plan.assumptions.retirementAge) ?? last
  const { workOptionalAt: optional, runsOutAt } = summary
  const chance = outcomes && Math.round(outcomes.successRate * 100)
  const missed = years.flatMap((y) => y.notAffordable.map((n) => ({ ...n, age: y.age, short: n.short * (inToday ? y.toToday : 1) })))
  return (
    <div className="plan-summary" aria-live="polite">
      <p className="sentence">
        You start with <b>{shortDollars(base.startNetWorth)}</b>, {plan.followsAccounts ? 'your net worth today' : 'the starting point you typed'}.{' '}
        You retire at <b>{retirement.age}</b> with <b>{shortDollars(retirement.netWorth * (inToday ? retirement.toToday : 1))}</b>.{' '}
        {optional === null ? 'Your savings never grow enough to make work optional. ' : optional > retirement.age ? <>Your savings are not enough to make work optional until <b>{optional}</b>. </> : <>Work is optional from <b>{optional}</b>. </>}
        {runsOutAt === null ? <>The money lasts to <b>{last.age}</b></> : <>The money runs out at <b className="bad">{runsOutAt}</b></>}
        {chance === null ? '.' : runsOutAt === null ? <> in <b>{chance}</b> of 100 simulated markets.</> : <>, and it lasts to {last.age} in <b>{chance}</b> of 100 simulated markets.</>}
      </p>
      {missed.map((m) => <p key={`${m.id}-${m.age}`} className="missed">{m.name} does not happen at {m.age}. You are {dollars(m.short)} short in cash and investments.</p>)}
    </div>
  )
}
