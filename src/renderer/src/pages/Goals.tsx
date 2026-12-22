import './Goals.css'
import { useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import type { Account, Cents, Goal, GoalDraft, IsoDate } from '@shared/types'
import { Button, Dialog, Empty, ErrorNote, Field, Legend, NumberInput, Page, Panel, Segmented, Stat, useWidth } from '@ui'
import { useApi, useChange } from '../data'
import { addMonths, money, monthName, percent, today } from '../format'
import { goalOutlook, type GoalOutlook } from './Goals.math'

type Row = { goal: Goal; outlook: GoalOutlook }
const faces = ['🎯', '⛑️', '🏡', '🏝️', '🚗', '🎓', '💍', '👶', '💻', '🎁']

export function Goals() {
  const now = today()
  const goals = useApi('listGoals'), accounts = useApi('listAccounts')
  const [editing, setEditing] = useState<Goal | 'new' | null>(null)
  const add = <Button look="primary" onClick={() => setEditing('new')}><Plus size={16} />New goal</Button>
  const error = goals.error ?? accounts.error
  if (!goals.data || !accounts.data) return <Page title="Goals"><ErrorNote error={error} /></Page>

  const rows = goals.data.map((goal): Row => ({ goal, outlook: goalOutlook(goal, now) }))
  const linked = new Set(goals.data.flatMap((g) => (g.funding.type === 'accounts' ? g.funding.accountIds : [])))
  const saved = goals.data.reduce((t, g) => t + (g.funding.type === 'manual' ? g.funding.saved : 0), 0) + accounts.data.filter((a) => linked.has(a.id)).reduce((t, a) => t + Math.max(0, a.balance), 0)
  const target = goals.data.reduce((t, g) => t + g.target, 0), monthly = rows.filter((r) => r.outlook.state !== 'done').reduce((t, r) => t + r.goal.monthlyContribution, 0)
  return (
    <Page title="Goals" actions={rows.length > 0 && add}>
      <ErrorNote error={error} />
      {!rows.length ? <Panel><Empty title="Save for something" action={add}>Name a goal, say how much it takes and what you put in each month. This page will show when you get there.</Empty></Panel> : <>
        <Panel>
          <div className="an-lead">
            <div className="an-side"><Stat hero label="Saved toward goals" value={money(saved)} note={`Out of ${money(target)} across ${rows.length} ${rows.length === 1 ? 'goal' : 'goals'}. ${money(monthly)} goes in each month.`} /></div>
            <Timeline rows={rows} now={now} />
          </div>
        </Panel>
        <div className="an-goal-cards">{rows.map((r) => <Card key={r.goal.id} {...r} accounts={accounts.data} onEdit={() => setEditing(r.goal)} />)}</div>
      </>}
      {editing && <Editor goal={editing === 'new' ? null : editing} accounts={accounts.data} now={now} onClose={() => setEditing(null)} />}
    </Page>
  )
}

/** One line per goal from today to the month it is projected to finish, with a mark at the date the owner picked. */
function Timeline({ rows, now }: { rows: Row[]; now: IsoDate }) {
  const [ref, width] = useWidth()
  const months = (date: IsoDate) => (Number(date.slice(0, 4)) - Number(now.slice(0, 4))) * 12 + Number(date.slice(5, 7)) - Number(now.slice(5, 7))
  const span = Math.min(180, Math.max(12, ...rows.flatMap((r) => [r.outlook.finish ? months(r.outlook.finish) : 0, r.goal.targetDate ? months(r.goal.targetDate) : 0])) + 2)
  const rowHeight = 36, left = Math.min(170, width * .32), right = width - 14, height = rows.length * rowHeight + 30
  const x = (month: number) => left + (Math.min(span, Math.max(0, month)) / span) * (right - left)
  const every = [3, 6, 12, 24, 36].find((n) => ((right - left) / span) * n > 66) ?? 60
  const ticks = Array.from({ length: Math.floor(span / every) + 1 }, (_, i) => i * every)
  return (
    <div className="stack">
      <Legend items={[{ name: 'Projected finish', color: 'var(--c1)' }, { name: 'Late', color: 'var(--c4)' }, { name: 'Date you picked', color: 'var(--ink)', line: true }]} />
      <div className="chart an-goal-line" ref={ref} style={{ minHeight: height }}>{width > 0 && (
        <svg height={height} role="img" aria-label={`When each goal finishes: ${rows.map((r) => `${r.goal.name} ${finishText(r.outlook)}`).join(', ')}`}>
          {ticks.map((t) => <g key={t}><line className="grid" x1={x(t)} x2={x(t)} y1={0} y2={height - 24} /><text x={x(t)} y={height - 6} textAnchor={t ? 'middle' : 'start'}>{t ? monthName(addMonths(now, t)).replace(/^(\w{3})\w*/, '$1') : 'Today'}</text></g>)}
          {rows.map(({ goal, outlook }, i) => {
            const y = i * rowHeight + rowHeight / 2, end = outlook.finish ? months(outlook.finish) : outlook.state === 'done' ? 0 : null
            const color = outlook.state === 'late' ? 'var(--c4)' : 'var(--c1)', letters = Math.floor(left / 8)
            return <g key={goal.id}>
              <text className="n" x={0} y={y + 5}>{goal.name.length > letters ? `${goal.name.slice(0, letters - 1)}…` : goal.name}</text>
              {end === null ? <text x={left + 8} y={y + 4}>No monthly amount yet</text> : <>
                <line x1={x(0)} x2={x(end)} y1={y} y2={y} stroke={color} strokeWidth={3} strokeLinecap="round" />
                <circle cx={x(end)} cy={y} r={6} fill={color} stroke="var(--surface)" strokeWidth={2}><title>{`${goal.name}: ${finishText(outlook)}`}</title></circle></>}
              {goal.targetDate && outlook.state !== 'done' && <line x1={x(months(goal.targetDate))} x2={x(months(goal.targetDate))} y1={y - 11} y2={y + 11} stroke="var(--ink)" strokeWidth={2.5} strokeLinecap="round"><title>{`Date you picked: ${monthName(goal.targetDate)}`}</title></line>}
            </g>
          })}
        </svg>
      )}</div>
    </div>
  )
}

const finishText = (o: GoalOutlook) => (o.state === 'done' ? 'Reached' : o.finish ? monthName(o.finish) : 'No date yet')

function Card({ goal, outlook, accounts, onEdit }: Row & { accounts: Account[]; onEdit: () => void }) {
  const { state, neededPerMonth } = outlook
  const names = goal.funding.type === 'accounts' ? accounts.filter((a) => goal.funding.type === 'accounts' && goal.funding.accountIds.includes(a.id)).map((a) => a.name) : []
  const gap = neededPerMonth === null ? 0 : neededPerMonth - goal.monthlyContribution
  return (
    <Panel className="an-goal">
      <div className="an-goal-top"><span className="face" aria-hidden>{goal.emoji}</span><h2 className="grow truncate">{goal.name}</h2><Button icon look="quiet" aria-label={`Edit ${goal.name}`} onClick={onEdit}><Pencil size={15} /></Button></div>
      <div><div className="row spread"><span className="big">{money(goal.saved)}</span><span className="muted">{percent(outlook.share, 0)} of {money(goal.target)}</span></div>
        <div className="meter" style={{ marginTop: 8 }} role="meter" aria-label={`${goal.name} saved`} aria-valuemin={0} aria-valuemax={goal.target / 100} aria-valuenow={goal.saved / 100}><i style={{ width: `${outlook.share * 100}%` }} /></div></div>
      <div>
        <div className="row spread"><b>{state === 'done' ? 'Reached' : outlook.finish ? `Finishes ${monthName(outlook.finish)}` : 'No finish date yet'}</b>{state === 'on time' && <span className="tag good">On time</span>}{state === 'late' && <span className="tag warn">Late</span>}{state === 'done' && <span className="tag good">Done</span>}</div>
        <p className="small muted" style={{ marginTop: 3 }}>
          {state === 'done' ? `${money(goal.saved - goal.target)} more than the target.` : <>
            {goal.monthlyContribution > 0 ? `${money(goal.monthlyContribution)} a month` : 'Nothing goes in each month'}{goal.targetDate && `, due ${monthName(goal.targetDate)}`}.
            {goal.targetDate && neededPerMonth === null && ' That date has passed.'}
            {neededPerMonth !== null && gap > 0 && ` ${money(neededPerMonth)} a month would make it on time.`}
            {neededPerMonth !== null && gap < -100 && ` ${money(neededPerMonth)} a month would be enough.`}</>}
        </p>
      </div>
      <p className="small faint truncate">{goal.funding.type === 'manual' ? 'Saved amount typed in by hand' : names.length ? `Counts ${names.join(' and ')}` : 'The linked account is gone. Edit the goal to pick another.'}</p>
    </Panel>
  )
}

function Editor({ goal, accounts, now, onClose }: { goal: Goal | null; accounts: Account[]; now: IsoDate; onClose: () => void }) {
  const [draft, setDraft] = useState<GoalDraft>(goal ? { id: goal.id, name: goal.name, emoji: goal.emoji, target: goal.target, targetDate: goal.targetDate, monthlyContribution: goal.monthlyContribution, funding: goal.funding }
    : { name: '', emoji: '🎯', target: 0, targetDate: null, monthlyContribution: 0, funding: { type: 'manual', saved: 0 } })
  const [sure, setSure] = useState(false)
  const save = useChange('saveGoal'), remove = useChange('deleteGoal')
  const set = (patch: Partial<GoalDraft>) => setDraft({ ...draft, ...patch })
  const usable = accounts.filter((a) => a.kind === 'cash' || a.kind === 'investment' || a.kind === 'other')
  const { funding } = draft
  const saved: Cents = funding.type === 'manual' ? funding.saved : accounts.filter((a) => funding.accountIds.includes(a.id)).reduce((t, a) => t + a.balance, 0)
  const ready = draft.name.trim() !== '' && draft.target > 0 && (funding.type === 'manual' || funding.accountIds.length > 0)
  const outlook = goalOutlook({ ...draft, saved }, now)
  const busy = save.isPending || remove.isPending
  return (
    <Dialog title={goal ? 'Edit goal' : 'New goal'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (ready) save.mutate([{ ...draft, name: draft.name.trim() }], { onSuccess: onClose }) }}>
        <Field label="Name"><input className="input" autoFocus value={draft.name} placeholder="Emergency fund" maxLength={60} onChange={(e) => set({ name: e.target.value })} /></Field>
        <div className="an-emoji-picks" role="group" aria-label="Picture">{[...new Set([draft.emoji, ...faces])].map((face) => <button key={face} type="button" aria-pressed={face === draft.emoji} aria-label={`Use ${face}`} onClick={() => set({ emoji: face })}>{face}</button>)}</div>
        <div className="an-two">
          <Field label="Target"><NumberInput unit="cents" min={0} value={draft.target || null} onChange={(target) => set({ target })} /></Field>
          <Field label="Put in each month"><NumberInput unit="cents" min={0} value={draft.monthlyContribution || null} onChange={(monthlyContribution) => set({ monthlyContribution })} /></Field>
        </div>
        <Field label="Date you want it by" hint="Leave it empty if there is no deadline."><input className="input" type="date" value={draft.targetDate ?? ''} onChange={(e) => set({ targetDate: e.target.value || null })} /></Field>
        <div className="field"><span className="label">Saved so far</span>
          <div><Segmented label="How the saved amount is counted" value={funding.type} options={[{ value: 'accounts', label: 'Use account balances' }, { value: 'manual', label: 'Type it in' }]}
            onChange={(type) => { if (type !== funding.type) set({ funding: type === 'manual' ? { type, saved } : { type, accountIds: [] } }) }} /></div>
          {funding.type === 'manual' ? <NumberInput unit="cents" min={0} label="Saved so far" value={funding.saved} onChange={(amount) => set({ funding: { type: 'manual', saved: amount } })} />
            : usable.length ? <div className="an-check-list">{usable.map((a) => <label key={a.id}><input type="checkbox" checked={funding.accountIds.includes(a.id)} onChange={(e) => set({ funding: { type: 'accounts', accountIds: e.target.checked ? [...funding.accountIds, a.id] : funding.accountIds.filter((id) => id !== a.id) } })} /><span className="grow truncate">{a.name}</span><span className="num muted">{money(a.balance)}</span></label>)}</div>
              : <span className="hint">There are no savings or investment accounts yet. Type the amount in instead.</span>}
        </div>
        <p className="small muted" style={{ minHeight: 18 }}>{!ready ? '' : outlook.state === 'done' ? 'This goal is already reached.' : `${outlook.finish ? `Finishes ${monthName(outlook.finish)}.` : 'Add a monthly amount to see when it finishes.'}${outlook.neededPerMonth !== null ? ` The date needs ${money(outlook.neededPerMonth)} a month.` : ''}`}</p>
        <ErrorNote error={save.error ?? remove.error} />
        <div className="dialog-foot">
          {goal && <Button look="danger" disabled={busy} style={{ marginRight: 'auto' }} onClick={() => (sure ? remove.mutate([goal.id], { onSuccess: onClose }) : setSure(true))}>{sure ? 'Delete for good' : 'Delete goal'}</Button>}
          <Button onClick={onClose}>Cancel</Button><Button type="submit" look="primary" disabled={!ready || busy}>{goal ? 'Save changes' : 'Create goal'}</Button>
        </div>
      </form>
    </Dialog>
  )
}
