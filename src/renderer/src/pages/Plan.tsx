import { useState } from 'react'
import { ChevronDown, Copy, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button, Dialog, Empty, ErrorNote, Field, NumberInput, Page, Panel } from '@ui'
import type { Plan as PlanData, PlanSeed } from '@shared/plan'
import { newPlan } from '@shared/project'
import { useApi, useChange } from '../data'
import { shortDollars } from '../format'
import { Menu, MenuItem } from './plan/Menu'
import { Planner } from './plan/Planner'
import { storePlan, type Change } from './plan/usePlanEditor'

const CURRENT_KEY = 'plan.current'

export function Plan() {
  const plans = useApi('listPlans')
  const seed = useApi('getPlanSeed')
  const [currentId, setCurrentId] = useState(() => localStorage.getItem(CURRENT_KEY))
  const [adding, setAdding] = useState(false)
  const open = (id: string) => { localStorage.setItem(CURRENT_KEY, id); setCurrentId(id); setAdding(false) }
  const [error, setError] = useState<Error | null>(null)
  const store = (plan: PlanData) => storePlan(plan).then(() => setError(null), (e: unknown) => setError(e instanceof Error ? e : new Error(String(e))))

  if (plans.error || seed.error) return <Page title="Life plan"><ErrorNote error={plans.error ?? seed.error} /></Page>
  if (!plans.data || !seed.data) return null
  const current = plans.data.find((p) => p.id === currentId) ?? plans.data[0]
  if (!current || adding) return (
    <Page title={current ? 'New plan' : 'Life plan'}>
      <ErrorNote error={error} />
      <FirstPlan seed={seed.data} name={current ? `Plan ${plans.data.length + 1}` : 'My plan'} onCancel={current ? () => setAdding(false) : undefined} onCreate={(plan) => { void store(plan); open(plan.id) }} />
    </Page>
  )
  return (
    <>
      <ErrorNote error={error} />
      <Planner key={current.id} saved={current} menu={(plan, change) => <PlanMenu plan={plan} plans={plans.data} change={change} onOpen={open} onAdd={() => setAdding(true)} onCopy={(copy) => { void store(copy); open(copy.id) }} />} />
    </>
  )
}

function PlanMenu({ plan, plans, change, onOpen, onAdd, onCopy }: { plan: PlanData; plans: PlanData[]; change: Change; onOpen: (id: string) => void; onAdd: () => void; onCopy: (plan: PlanData) => void }) {
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null)
  const remove = useChange('deletePlan')
  const close = () => setDialog(null)
  return (
    <>
      <h1><Menu look="title" name={`${plan.name}. Switch, rename or copy plans`} label={<><span className="truncate">{plan.name}</span><ChevronDown size={20} /></>}>
        {plans.length > 1 && <>{plans.map((p) => <MenuItem key={p.id} current={p.id === plan.id} onPick={() => onOpen(p.id)}><span>{p.id === plan.id ? plan.name : p.name}</span></MenuItem>)}<hr /></>}
        <MenuItem onPick={onAdd}><Plus size={16} /><span>New plan</span></MenuItem>
        <MenuItem onPick={() => onCopy({ ...structuredClone(plan), id: crypto.randomUUID(), name: `${plan.name} copy` })}><Copy size={16} /><span>Duplicate</span></MenuItem>
        <MenuItem onPick={() => setDialog('rename')}><Pencil size={16} /><span>Rename</span></MenuItem>
        <MenuItem onPick={() => setDialog('delete')}><Trash2 size={16} /><span>Delete</span></MenuItem>
      </Menu></h1>
      {dialog === 'rename' && <Dialog title="Rename plan" onClose={close}><form className="stack" onSubmit={(e) => { e.preventDefault(); const name = String(new FormData(e.currentTarget).get('name')).trim(); if (name) change((p) => ({ ...p, name })); close() }}>
        <Field label="Name"><input className="input" name="name" defaultValue={plan.name} maxLength={60} autoFocus required /></Field>
        <div className="dialog-foot"><Button onClick={close}>Cancel</Button><Button look="primary" type="submit">Rename</Button></div></form></Dialog>}
      {dialog === 'delete' && <Dialog title={`Delete ${plan.name}?`} onClose={close}>
        <p>Its events and what-ifs go with it. You can't get them back.</p><ErrorNote error={remove.error} />
        <div className="dialog-foot"><Button onClick={close}>Keep it</Button><Button look="danger" disabled={remove.isPending} onClick={() => remove.mutate([plan.id], { onSuccess: close })}>Delete plan</Button></div></Dialog>}
    </>
  )
}

/** Late in the year, the first full year of the plan is the next one. */
function firstYear(): number { const now = new Date(); return now.getMonth() >= 6 ? now.getFullYear() + 1 : now.getFullYear() }

/** Asks only for what the accounts don't say. */
function FirstPlan({ seed, name, onCreate, onCancel }: { seed: PlanSeed; name: string; onCreate: (plan: PlanData) => void; onCancel: (() => void) | undefined }) {
  const [age, setAge] = useState<number | null>(null)
  const [salary, setSalary] = useState<number | null>(null)
  const [spending, setSpending] = useState<number | null>(null)
  const { start } = seed
  const invested = start.taxable + start.pretax + start.roth, owed = start.debts.reduce((sum, d) => sum + d.balance, 0)
  const needsAge = seed.birthYear === null, needsSalary = seed.salary === null, needsSpending = seed.monthlySpending <= 0
  const ready = (!needsAge || age !== null) && (!needsSalary || salary !== null) && (!needsSpending || spending !== null)
  const create = () => onCreate(newPlan(
    { ...seed, birthYear: seed.birthYear ?? new Date().getFullYear() - (age ?? 30), salary: seed.salary ?? salary, monthlySpending: needsSpending ? (spending ?? 0) : seed.monthlySpending },
    { id: crypto.randomUUID(), name, startYear: firstYear() }
  ))
  const found = [start.cash > 0 && `${shortDollars(start.cash)} in cash`, invested > 0 && `${shortDollars(invested)} invested`, owed > 0 && `${shortDollars(owed)} owed`, !needsSpending && `${shortDollars(seed.monthlySpending)} a month in living costs`, seed.monthlyRent > 0 && `${shortDollars(seed.monthlyRent)} a month in rent`].filter((f) => f !== false)
  return (
    <Panel>
      <Empty title="See your money for the rest of your life">
        {found.length > 0 ? `Your accounts show ${found.join(', ')}. The plan starts from there, and you can change every number later.` : 'Answer these and the plan draws itself. You can change every number later.'}
      </Empty>
      <form className="first-plan" onSubmit={(e) => { e.preventDefault(); if (ready) create() }}>
        {needsAge && <Field label="How old are you?"><NumberInput value={age} min={10} max={100} onChange={(v) => setAge(Math.round(v))} /></Field>}
        {needsSalary && <Field label="What do you earn a year, before tax?"><NumberInput unit="dollars" value={salary} min={0} onChange={setSalary} /></Field>}
        {needsSpending && <Field label="What do you spend a month, without rent?"><NumberInput unit="dollars" value={spending} min={0} onChange={setSpending} /></Field>}
        <div className="row" style={{ justifyContent: 'center' }}>{onCancel && <Button onClick={onCancel}>Cancel</Button>}<Button look="primary" type="submit" disabled={!ready}>Draw my plan</Button></div>
      </form>
    </Panel>
  )
}
