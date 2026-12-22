import { useState, type CSSProperties } from 'react'
import { Check, ChevronDown, Plus, Trash2 } from 'lucide-react'
import { Button, Field, Switch } from '@ui'
import type { Assumptions, Plan, PlanYear, Projection, Scenario } from '@shared/plan'
import { adoptScenario, deleteScenario } from '@shared/project'
import { dollars, percent, shortDollars } from '../../format'
import { buildScenario, eventTypes, createEvent, specOf, whatIfs } from './eventSpecs'
import { EventFields, removeEvent } from './EventEditor'
import { filingStatuses, levers, type NumberKey } from './leverSpecs'
import { Lever } from './Levers'
import { Menu, MenuItem } from './Menu'
import type { Change } from './usePlanEditor'

export interface WhatIf { scenario: Scenario; color: string; projection: Projection }

const show = (key: NumberKey, value: number) => { const { unit } = levers[key]; return unit === 'dollars' ? dollars(value) : unit === 'percent' ? percent(value, 2).replace(/\.?0+%$/, '%') : String(value) }

export function WhatIfs({ plan, base, items, inToday, change }: { plan: Plan; base: Projection; items: WhatIf[]; inToday: boolean; change: Change }) {
  const [openId, setOpenId] = useState<string | null>(null)
  const open = items.find((i) => i.scenario.id === openId)
  const edit = (id: string, make: (s: Scenario) => Scenario, key: string | null = null) => change((p) => ({ ...p, scenarios: p.scenarios.map((s) => (s.id === id ? make(s) : s)) }), key && `what-if:${id}:${key}`)
  const add = (template: Parameters<typeof buildScenario>[0], name: string) => {
    const { scenario, events } = buildScenario(template, name)
    change((p) => ({ ...p, events: [...p.events, ...events], scenarios: [...p.scenarios, scenario] }))
    setOpenId(scenario.id)
  }
  const retirementAge = Math.min(plan.assumptions.retirementAge, base.years.at(-1)!.age)
  const difference = (p: Projection, pick: (years: PlanYear[]) => PlanYear | undefined) => {
    const theirs = pick(p.years), ours = pick(base.years)
    if (!theirs || !ours) return null
    return (theirs.netWorth - ours.netWorth) * (inToday ? ours.toToday : 1)
  }
  return (
    <section className="what-ifs" aria-label="What-ifs">
      <div className="what-if-row">
        <h2>What if</h2>
        {items.map(({ scenario: s, color, projection }) => {
          const later = difference(projection, (years) => years.find((y) => y.age === retirementAge)), end = difference(projection, (years) => years.at(-1))
          const missed = projection.years.flatMap((y) => y.notAffordable.map((n) => ({ ...n, age: y.age }))).find((n) => s.events[n.id])
          return (
            <div key={s.id} className="what-if" data-on={s.shown ? '' : undefined} data-open={openId === s.id ? '' : undefined} style={{ '--what-if': color } as CSSProperties}>
              <button type="button" className="toggle" aria-pressed={s.shown} onClick={() => edit(s.id, (o) => ({ ...o, shown: !o.shown }))}>
                <i className="box">{s.shown && <Check size={12} strokeWidth={3.5} />}</i>
                <span><b>{s.name}</b>{missed ? <span className="small loss">{shortDollars(missed.short)} short at {missed.age}, so it does not happen</span> : <span className="small num"><Difference value={later} /> at {retirementAge}, <Difference value={end} /> at {base.years.at(-1)!.age}</span>}</span>
              </button>
              <button type="button" className="adjust" aria-expanded={openId === s.id} aria-label={`Adjust ${s.name}`} onClick={() => { setOpenId(openId === s.id ? null : s.id); if (!s.shown) edit(s.id, (o) => ({ ...o, shown: true })) }}><ChevronDown size={16} /></button>
            </div>
          )
        })}
        <Menu label={<><Plus size={16} />What if</>} name="Add a what-if" wide>
          {whatIfs.map((w) => {
            const built = w.build(plan), Icon = w.icon
            return <MenuItem key={w.name} disabled={typeof built === 'string'} onPick={() => { if (typeof built !== 'string') add(built, w.name) }}><Icon size={16} /><span>{w.name}{typeof built === 'string' && <span className="small">{built}</span>}</span></MenuItem>
          })}
          <MenuItem onPick={() => add({}, 'My what-if')}><Plus size={16} /><span>Start from nothing</span></MenuItem>
        </Menu>
      </div>
      {open && <Editor key={open.scenario.id} plan={plan} item={open} change={change} edit={(make, key) => edit(open.scenario.id, make, key)} onDone={() => setOpenId(null)} />}
    </section>
  )
}

function Difference({ value }: { value: number | null }) {
  if (value === null) return <span className="muted">no change</span>
  if (Math.abs(value) < 500) return <span className="muted">no change</span>
  return <span className={value > 0 ? 'gain' : 'loss'}>{value > 0 ? '+' : ''}{shortDollars(value)}</span>
}

function Editor({ plan, item: { scenario: s, color }, change, edit, onDone }: { plan: Plan; item: WhatIf; change: Change; edit: (make: (s: Scenario) => Scenario, key?: string | null) => void; onDone: () => void }) {
  const changed = (Object.keys(s.changes) as (keyof Assumptions)[]).filter((k): k is NumberKey => k !== 'filingStatus')
  const own = plan.events.filter((e) => !e.enabled && s.events[e.id])
  const planned = plan.events.filter((e) => e.enabled)
  const without = <K extends string>(record: Partial<Record<K, unknown>>, key: K) => { const { [key]: _gone, ...rest } = record; return rest }
  return (
    <div className="panel what-if-editor" style={{ '--what-if': color } as CSSProperties}>
      <div className="row wrap">
        <input className="input name" aria-label="Name of this what-if" value={s.name} maxLength={60} onChange={(e) => edit((o) => ({ ...o, name: e.target.value }), 'name')} />
        <span className="grow" />
        <Button look="danger" onClick={() => { change((p) => deleteScenario(p, s.id)); onDone() }}><Trash2 size={16} />Delete</Button>
        <Button look="primary" onClick={() => { change((p) => adoptScenario(p, s.id)); onDone() }}>Make this my plan</Button>
      </div>
      <div className="what-if-body">
        {(changed.length > 0 || s.changes.filingStatus) && <div className="lever-stack">
          {changed.map((k) => <Lever key={k} name={k} value={s.changes[k] ?? plan.assumptions[k]} planValue={`Your plan has ${show(k, plan.assumptions[k])}`}
            onChange={(v) => edit((o) => ({ ...o, changes: { ...o.changes, [k]: v } }), k)} onReset={() => edit((o) => ({ ...o, changes: without(o.changes, k) }))} />)}
          {s.changes.filingStatus && <Field label="Filing status"><select className="input" value={s.changes.filingStatus} onChange={(e) => { const next = filingStatuses.find((f) => f.value === e.target.value); if (next) edit((o) => ({ ...o, changes: { ...o.changes, filingStatus: next.value } })) }}>{filingStatuses.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}</select></Field>}
        </div>}
        {own.map((e) => <fieldset key={e.id} className="own-event"><legend>{specOf(e.type).label}</legend><EventFields plan={plan} event={e} scenarioId={s.id} change={change} />
          <Button size="sm" look="quiet" onClick={() => { if (plan.scenarios.some((o) => o.id !== s.id && e.id in o.events)) edit((o) => ({ ...o, events: without(o.events, e.id) as Scenario['events'] })); else change((p) => removeEvent(p, e.id)) }}>Leave this out</Button></fieldset>)}
        {planned.length > 0 && <fieldset className="planned"><legend>Events in your plan</legend>
          {planned.map((e) => <label key={e.id} className="row"><Switch label={e.name} checked={s.events[e.id] ?? true} onChange={(on) => edit((o) => ({ ...o, events: on ? without(o.events, e.id) as Scenario['events'] : { ...o.events, [e.id]: false } }))} />{e.name} at {e.age}</label>)}</fieldset>}
      </div>
      <div className="row wrap">
        <Menu label={<><Plus size={16} />Change a number</>} name="Change a number" wide>
          {(Object.keys(levers) as NumberKey[]).filter((k) => !(k in s.changes)).map((k) => <MenuItem key={k} onPick={() => edit((o) => ({ ...o, changes: { ...o.changes, [k]: plan.assumptions[k] } }))}><span>{levers[k].label}</span></MenuItem>)}
        </Menu>
        <Menu label={<><Plus size={16} />Add an event</>} name="Add an event to this what-if" wide>
          {eventTypes.map((t) => { const { icon: Icon, label } = specOf(t); return <MenuItem key={t} onPick={() => { const e = createEvent(plan, t, { enabled: false }); change((p) => ({ ...p, events: [...p.events, e], scenarios: p.scenarios.map((o) => (o.id === s.id ? { ...o, events: { ...o.events, [e.id]: true } } : o)) })) }}><Icon size={16} /><span>{label}</span></MenuItem> })}
        </Menu>
      </div>
    </div>
  )
}
