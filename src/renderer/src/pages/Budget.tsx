import './Budget.css'
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { BudgetLine, BudgetPeriod, BudgetView, Cents, IsoDate } from '@shared/types'
import { Button, Empty, ErrorNote, NumberInput, Page, Panel, Segmented, Stat, Switch } from '@ui'
import { api, queryClient, useApi, useChange } from '../data'
import { addDays, addMonths, money, monthName, monthStart, percent, shortDate, today } from '../format'
import { useNav } from '../nav'
import { flowTotals, Named } from './CashFlow.parts'

const lengths = [{ value: 'month', label: 'Monthly' }, { value: 'week', label: 'Weekly' }] as const
const weekStart = (date: IsoDate) => addDays(date, -new Date(`${date}T12:00:00`).getDay())
const startOf = (period: BudgetPeriod, date: IsoDate) => (period === 'month' ? monthStart(date) : weekStart(date))
const shift = (period: BudgetPeriod, start: IsoDate, by: number) => (period === 'month' ? addMonths(start, by) : addDays(start, by * 7))
const daysFrom = (from: IsoDate, to: IsoDate) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

const room = (l: BudgetLine) => l.budget + l.rollover
/** The hint, the button and the fill-all button all use this same amount, rounded up so a steady bill never lands a few cents over. */
const usual = (l: BudgetLine): Cents => Math.max(0, Math.ceil(l.average / 100) * 100)
/** Amounts show whole dollars, so less than half a dollar over is not over. */
const isOver = (left: Cents) => left <= -50
const sum = (lines: BudgetLine[], of: (l: BudgetLine) => Cents) => lines.reduce((t, l) => t + of(l), 0)
const hasBudget = (l: BudgetLine) => l.budget > 0 || l.rollover !== 0

/** The share of a period's spending that has usually happened by this day. Rent on the 1st makes a straight line misleading. */
function usePace(period: BudgetPeriod, view: BudgetView | undefined, now: IsoDate) {
  const start = view?.start ?? now
  const running = !!view && view.start <= now && now <= view.end
  return useQuery({
    queryKey: ['getCashFlow', 'pace', period, start, now], enabled: running,
    queryFn: async () => {
      const day = daysFrom(start, now)
      const earlier = Array.from({ length: period === 'month' ? 3 : 8 }, (_, i) => shift(period, start, -i - 1))
      const spent = await Promise.all(earlier.flatMap((from) => {
        const end = addDays(shift(period, from, 1), -1), soFar = addDays(from, day)
        return [api.getCashFlow({ from, to: soFar < end ? soFar : end }), api.getCashFlow({ from, to: end })]
      }))
      const add = (parity: number) => spent.reduce((t, flow, i) => (i % 2 === parity ? t + flowTotals(flow).expenses : t), 0)
      return { share: add(1) > 0 ? add(0) / add(1) : null }
    }
  })
}

export function Budget() {
  const { go } = useNav()
  const now = today()
  const [period, setPeriod] = useState<BudgetPeriod>('month')
  const [start, setStart] = useState(() => startOf('month', now))
  const [showUnused, setShowUnused] = useState(false)
  const query = useApi('getBudget', { period, start }), categories = useApi('listCategories')
  const view = query.data
  const pace = usePace(period, view, now)
  const error = query.error ?? categories.error ?? pace.error
  const fill = useMutation<void, Error, BudgetLine[]>({
    mutationFn: async (lines) => { for (const l of lines) await api.setBudget({ categoryId: l.category.id, period, amount: usual(l), rollsOver: l.rollsOver }) },
    onSettled: () => queryClient.invalidateQueries()
  })

  const current = start === startOf(period, now)
  const label = period === 'month' ? monthName(start) : `${shortDate(start)} to ${shortDate(addDays(start, 6))}`
  const actions = <>
    <div className="an-period-nav">
      {!current && <Button look="quiet" onClick={() => setStart(startOf(period, now))}>This {period}</Button>}
      <Button icon look="quiet" aria-label={`Previous ${period}`} onClick={() => setStart(shift(period, start, -1))}><ChevronLeft size={18} /></Button>
      <b aria-live="polite">{label}</b>
      <Button icon look="quiet" aria-label={`Next ${period}`} onClick={() => setStart(shift(period, start, 1))}><ChevronRight size={18} /></Button>
    </div>
    <Segmented label="Budget length" value={period} options={lengths} onChange={(p) => { setPeriod(p); setStart(startOf(p, now)) }} />
  </>
  if (!view || !categories.data || (pace.isLoading && !pace.data)) return <Page title="Budget" actions={actions}><ErrorNote error={error} /></Page>
  // Amounts take effect from the current period, so an earlier one can only be read.
  const locked = view.end < now

  const budgeted = view.expenses.filter(hasBudget)
  const open = view.expenses.filter((l) => !hasBudget(l) && (l.actual !== 0 || usual(l) > 0))
  const showAll = showUnused || (!budgeted.length && !open.length)
  const listed = new Set([...view.income, ...view.expenses].map((l) => l.category.id))
  const unused = [...view.expenses.filter((l) => !hasBudget(l) && !open.includes(l)), ...categories.data.filter((c) => c.kind === 'expense' && !listed.has(c.id)).map((category): BudgetLine => ({ category, budget: 0, actual: 0, rollover: 0, rollsOver: false, average: 0 }))]
  const income = view.income.filter((l) => hasBudget(l) || l.actual !== 0 || usual(l) > 0)
  const fillable = [...view.income, ...view.expenses].filter((l) => l.budget === 0 && usual(l) > 0)
  const groups = [...Map.groupBy(budgeted, (l) => l.category.group)]
  const openLine = (l: BudgetLine) => go('transactions', { categoryId: l.category.id, from: view.start, to: view.end })
  const fillButton = (look: 'plain' | 'primary') => !locked && fillable.length > 0 && <Button look={look} size={look === 'plain' ? 'sm' : 'md'} disabled={fill.isPending} onClick={() => fill.mutate(fillable)}>Fill {fillable.length} empty {fillable.length === 1 ? 'budget' : 'budgets'} from averages</Button>
  const row = (l: BudgetLine, kind: 'expense' | 'income' = 'expense') => <Line key={l.category.id} line={l} kind={kind} period={period} locked={locked} onOpen={() => openLine(l)} />

  if (!listed.size && !unused.length) return <Page title="Budget" actions={actions}><Panel><Empty title="No categories yet" action={<Button look="primary" onClick={() => go('rules')}>Add a category</Button>}>A budget is an amount for each category.</Empty></Panel></Page>
  return (
    <Page title="Budget" actions={actions}>
      <ErrorNote error={error ?? fill.error} />
      {budgeted.length ? <Lead view={view} period={period} now={now} usualShare={pace.data?.share ?? null} unplanned={sum(open, (l) => l.actual)} />
        : locked ? <Panel><Empty title={`No budget for ${label}`} action={<Button onClick={() => setStart(startOf(period, now))}>Go to this {period}</Button>}>Budgets start in the {period} you set them. The list below shows what was spent.</Empty></Panel>
        : <Panel><Empty title="Set your first budget" action={fillButton('primary')}>{fillable.length ? 'Start from what you usually spend in each category, then change any amount in the list below.' : 'Pick any category below and type an amount for it.'}</Empty></Panel>}
      <Panel flush>
        <table className="table an-budget-table">
          <colgroup><col className="c-name" /><col /><col className="c-num" /><col className="c-amount" /><col className="c-left" /></colgroup>
          <thead><tr><th>Category</th><th /><th className="r">{locked ? 'Total' : 'So far'}</th><th className="r">Budget</th><th className="r">Left</th></tr></thead>
          {income.length > 0 && <tbody>
            <GroupRow locked={locked} name="Income expected" actual={sum(income, (l) => l.actual)} budget={sum(income, room)} left={sum(income, room) - sum(income, (l) => l.actual)} income />
            {income.map((l) => row(l, 'income'))}
          </tbody>}
          {groups.map(([name, lines]) => <tbody key={name}>
            <GroupRow locked={locked} name={name} actual={sum(lines, (l) => l.actual)} budget={sum(lines, room)} left={sum(lines, room) - sum(lines, (l) => l.actual)} />
            {lines.map((l) => row(l))}
          </tbody>)}
          {open.length > 0 && <tbody>
            <tr className="group"><th scope="rowgroup" colSpan={2}><span className="row wrap">Spending without a budget{budgeted.length > 0 && fillButton('plain')}</span></th><td className="r">{money(sum(open, (l) => l.actual))}</td><td /><td /></tr>
            {open.map((l) => row(l))}
          </tbody>}
          {!locked && unused.length > 0 && <tbody>
            {(budgeted.length > 0 || open.length > 0) && <tr><td colSpan={5}><button type="button" className="an-text-btn" aria-expanded={showUnused} onClick={() => setShowUnused(!showUnused)}>{showUnused ? 'Hide' : 'Show'} {unused.length} other categories</button></td></tr>}
            {showAll && unused.map((l) => row(l))}
          </tbody>}
        </table>
      </Panel>
      <p className="small muted">{locked ? `This ${period} is over, so its amounts can no longer change.` : `Click an amount to change it. Changes count from this ${period} on, and earlier ones keep what they had.`}</p>
    </Page>
  )
}

function Lead({ view, period, now, usualShare, unplanned }: { view: BudgetView; period: BudgetPeriod; now: IsoDate; usualShare: number | null; unplanned: Cents }) {
  const total = sum(view.expenses, room), spent = sum(view.expenses, (l) => l.actual), left = total - spent
  const past = view.end < now, future = view.start > now
  const elapsed = (daysFrom(view.start, now) + 1) / (daysFrom(view.start, view.end) + 1)
  const expected = total * (usualShare ?? elapsed)
  const used = total > 0 ? spent / total : 0
  const state = left < 0 ? 'over' : past ? 'done' : future ? 'ahead' : spent <= expected * 1.03 ? 'on track' : 'fast'
  const mark = Math.min(1, expected / Math.max(1, total))
  const daysLeft = Math.max(1, view.daysLeft)
  return (
    <Panel>
      <div className="an-lead">
        <div className="an-side">
          <Stat hero label={left < 0 ? 'Over budget' : past ? 'Left unspent' : 'Left to spend'} value={money(Math.abs(left))}
            note={past ? undefined : future ? `Planned for ${period === 'month' ? monthName(view.start) : 'the week'}` : left > 0 ? `${daysLeft === 1 ? 'Last day' : `${daysLeft} days left`}, about ${money(left / daysLeft)} a day` : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`} />
        </div>
        <div className="an-pace">
          <div className="row spread"><span><b>{money(spent)}</b> <span className="muted">spent of {money(total)}</span></span>
            {state === 'on track' && <span className="tag good">On track</span>}{state === 'fast' && <span className="tag warn">Ahead of your usual pace</span>}{state === 'over' && <span className="tag bad">Over budget</span>}{state === 'done' && <span className="tag good">Finished under budget</span>}</div>
          <div className={`an-pace-bar ${left < 0 ? 'over' : ''}`} role="meter" aria-label="Budget spent" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used * 100)}>
            <div className="track"><i style={{ width: `${Math.min(100, Math.max(0, used * 100))}%` }} /></div>
            {!past && !future && <div className={`now ${mark > .85 ? 'end' : mark < .15 ? 'start' : ''}`} style={{ left: `${mark * 100}%` }}><span>{usualShare === null ? 'Even pace' : 'Usual by today'}</span></div>}
          </div>
          <p className="small muted">
            {!past && !future && (usualShare === null ? `An even pace would be ${money(expected)} by today. ` : `By this day you have usually spent ${percent(usualShare, 0)} of the ${period}'s total, which is ${money(expected)} of this budget. `)}
            {unplanned > 0 && `${money(unplanned)} of the spending is in categories without a budget.`}
          </p>
        </div>
      </div>
    </Panel>
  )
}

const leftText = (left: Cents, income: boolean, over: boolean) => income
  ? (left > 0 ? `${money(left)} ${over ? 'short' : 'to come'}` : left < 0 ? `${money(-left)} extra` : 'All in')
  : isOver(left) ? <span className="loss">{money(-left)} over</span> : money(left)

function GroupRow({ name, actual, budget, left, locked, income = false }: { name: string; actual: Cents; budget: Cents; left: Cents; locked: boolean; income?: boolean }) {
  return <tr className="group"><th scope="rowgroup" colSpan={2}>{name}</th><td className="r">{money(actual)}</td><td className="r">{budget ? money(budget) : ''}</td><td className="r">{budget ? leftText(left, income, locked) : ''}</td></tr>
}

function Line({ line, kind, period, locked, onOpen }: { line: BudgetLine; kind: 'expense' | 'income'; period: BudgetPeriod; locked: boolean; onOpen: () => void }) {
  const [draft, setDraft] = useState<{ amount: Cents; rollsOver: boolean } | null>(null)
  const save = useChange('setBudget')
  const cell = useRef<HTMLSpanElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  const editing = draft !== null
  useEffect(() => {
    if (editing) cell.current?.querySelector('input')?.select()
    else if (refocus.current) { refocus.current = false; button.current?.focus() }
  }, [editing])

  const { category } = line
  const total = room(line), left = total - line.actual, usualAmount = usual(line)
  const close = () => { save.reset(); setDraft(null) }
  const store = (amount: Cents, rollsOver: boolean) => save.mutate([{ categoryId: category.id, period, amount, rollsOver }], { onSuccess: () => setDraft(null) })
  const commit = () => {
    const input = cell.current?.querySelector('input')
    if (!draft || save.isPending || input?.getAttribute('aria-invalid') === 'true') return
    const amount = input?.value.trim() === '' ? 0 : draft.amount
    if (amount === line.budget && draft.rollsOver === line.rollsOver) close()
    else store(amount, draft.rollsOver)
  }
  const share = total > 0 ? line.actual / total : isOver(left) ? 1 : 0
  return (
    <tr onBlur={(e) => { if (editing && !e.currentTarget.contains(e.relatedTarget)) commit() }}
      onKeyDown={(e) => { if (editing && e.key === 'Escape') { refocus.current = true; close() } }}>
      <td><Named emoji={category.emoji}><button type="button" className="an-text-btn plain" onClick={onOpen}>{category.name}</button></Named></td>
      <td>{editing ? (
        <div className="an-budget-help">
          {save.error ? <span className="loss" role="alert">{save.error.message}</span>
            : usualAmount > 0 ? <span>Usually {money(usualAmount)} {draft.amount !== usualAmount && <button type="button" className="an-text-btn" onClick={() => { refocus.current = true; store(usualAmount, draft.rollsOver) }}>Use it</button>}</span> : <span>Enter saves</span>}
          {kind === 'expense' && <label>Carry over what is left<Switch label="Carry over what is left" checked={draft.rollsOver} onChange={(rollsOver) => setDraft({ ...draft, rollsOver })} /></label>}
        </div>
      ) : hasBudget(line) ? <div className={`meter ${kind === 'income' ? 'whole' : isOver(left) ? 'over' : ''}`} role="meter" aria-label={`${category.name} ${kind === 'income' ? 'received' : 'spent'}`} aria-valuemin={0} aria-valuemax={Math.max(0, total) / 100} aria-valuenow={line.actual / 100}><i style={{ width: `${Math.min(100, Math.max(0, share * 100))}%` }} /></div>
        : usualAmount > 0 && !locked ? <span className="small muted">Usually {money(usualAmount)} <button type="button" className="an-text-btn" disabled={save.isPending} aria-label={`Use ${money(usualAmount)} for ${category.name}`} onClick={() => store(usualAmount, line.rollsOver)}>Use it</button>{save.error && <span className="loss" role="alert"> {save.error.message}</span>}</span> : null}</td>
      <td className="r">{money(line.actual)}</td>
      <td className="r">{editing
        ? <span ref={cell} className="an-editor" onKeyDown={(e) => { if (e.key === 'Enter') { refocus.current = true; commit() } }}><NumberInput unit="cents" min={0} label={`Budget for ${category.name}`} value={draft.amount} onChange={(amount) => setDraft({ ...draft, amount })} /></span>
        : locked ? (line.budget ? money(line.budget) : '') : <button ref={button} type="button" className={`an-amount-btn ${line.budget ? '' : 'unset'}`} aria-label={`Budget for ${category.name}, ${line.budget ? money(line.budget) : 'not set'}`} onClick={() => setDraft({ amount: line.budget, rollsOver: line.rollsOver })}>{line.budget ? money(line.budget) : 'Set'}</button>}
        {!editing && line.rollover !== 0 && <div className={`small ${line.rollover < 0 ? 'loss' : 'muted'}`}>{money(line.rollover)} carried in</div>}</td>
      <td className="r">{total !== 0 ? leftText(left, kind === 'income', locked) : ''}</td>
    </tr>
  )
}
