import './Budget.css'
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { BudgetLine, BudgetPeriod, BudgetView, Category, Cents, IsoDate } from '@shared/types'
import { allocation, expectedIncome, fitting, usual } from '@shared/budget'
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
/** Amounts show whole dollars, so less than half a dollar over is not over. */
const isOver = (left: Cents) => left <= -50
const sum = (lines: BudgetLine[], of: (l: BudgetLine) => Cents) => lines.reduce((t, l) => t + of(l), 0)
const blank = (category: Category): BudgetLine => ({ category, budget: 0, isSet: false, actual: 0, rollover: 0, rollsOver: false, average: 0 })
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
  const unused = [...view.expenses.filter((l) => !hasBudget(l) && !open.includes(l)), ...categories.data.filter((c) => c.kind === 'expense' && !listed.has(c.id)).map(blank)]
  const expected = view.income.filter((l) => l.isSet || l.actual !== 0 || usual(l) > 0)
  const income = expected.length || locked ? expected : categories.data.filter((c) => c.kind === 'income').map(blank)
  const { left: unbudgeted } = allocation(view)
  const empty = view.expenses.filter((l) => l.budget === 0 && usual(l) > 0)
  const fillable = fitting(empty, unbudgeted), tooBig = empty.length - fillable.length
  const groups = [...Map.groupBy(budgeted, (l) => l.category.group)]
  const planned = (l: BudgetLine) => locked ? l.budget : expectedIncome(l)
  const received = sum(income, (l) => l.actual), expectedTotal = sum(income, planned)
  const spent = sum(view.expenses, (l) => l.actual), budgetedTotal = sum(view.expenses, (l) => l.budget), carried = sum(view.expenses, (l) => l.rollover)
  const leftTotal = budgetedTotal + carried - spent
  const openLine = (l: BudgetLine) => go('transactions', { categoryId: l.category.id, from: view.start, to: view.end })
  const fillButton = (look: 'plain' | 'primary') => !locked && fillable.length > 0 && <Button look={look} size={look === 'plain' ? 'sm' : 'md'} disabled={fill.isPending} onClick={() => fill.mutate(fillable)}>Fill {fillable.length} empty {fillable.length === 1 ? 'budget' : 'budgets'} from averages</Button>
  const row = (l: BudgetLine, kind: 'expense' | 'income' = 'expense') => <Line key={l.category.id} line={l} kind={kind} period={period} locked={locked} limit={l.budget + unbudgeted} onOpen={() => openLine(l)} />

  if (!listed.size && !unused.length) return <Page title="Budget" actions={actions}><Panel><Empty title="No categories yet" action={<Button look="primary" onClick={() => go('rules')}>Add a category</Button>}>A budget is an amount for each category.</Empty></Panel></Page>
  return (
    <Page title="Budget" actions={actions}>
      <ErrorNote error={error ?? fill.error} />
      <Income view={view} period={period} now={now} />
      {budgeted.length ? <Lead view={view} period={period} now={now} usualShare={pace.data?.share ?? null} unplanned={sum(open, (l) => l.actual)} />
        : locked ? <Panel><Empty title={`No budget for ${label}`} action={<Button onClick={() => setStart(startOf(period, now))}>Go to this {period}</Button>}>Budgets start in the {period} you set them. The list below shows what was spent.</Empty></Panel>
        : <Panel><Empty title="Set your first budget" action={fillButton('primary')}>{fillable.length ? 'Start from what you usually spend in each category, then change any amount in the list below.' : 'Pick any category below and type an amount for it.'}</Empty></Panel>}
      <Panel flush>
        <table className="table an-budget-table">
          <colgroup><col className="c-name" /><col /><col className="c-num" /><col className="c-amount" /><col className="c-left" /></colgroup>
          <thead><tr><th>Category</th><th /><th className="r">{locked ? 'Total' : 'So far'}</th><th className="r">Budget</th><th className="r">Left</th></tr></thead>
          {income.length > 0 && <tbody>
            <SectionRow name="Income" actual={[received, 'received']} budget={[expectedTotal, 'expected']} left={expectedTotal > 0 && (received > expectedTotal ? [received - expectedTotal, 'extra'] : [expectedTotal - received, locked ? 'short' : 'to come'])} />
            {income.map((l) => row(l, 'income'))}
          </tbody>}
          <tbody>
            <SectionRow name="Expenditures" actual={[spent, 'spent']} budget={[budgetedTotal, 'budgeted']} carried={carried} left={budgetedTotal + carried > 0 && (isOver(leftTotal) ? [-leftTotal, 'over'] : [leftTotal, 'left'])} />
          </tbody>
          {groups.map(([name, lines]) => <tbody key={name}>
            <GroupRow locked={locked} name={name} actual={sum(lines, (l) => l.actual)} budget={sum(lines, (l) => l.budget)} carried={sum(lines, (l) => l.rollover)} />
            {lines.map((l) => row(l))}
          </tbody>)}
          {open.length > 0 && <tbody>
            <tr className="group"><th scope="rowgroup" colSpan={2}><span className="row wrap">Spending without a budget{budgeted.length > 0 && fillButton('plain')}{!locked && tooBig > 0 && <span className="small muted">{tooBig} {tooBig === 1 ? "doesn't" : "don't"} fit in what is left to budget</span>}</span></th><td className="r">{money(sum(open, (l) => l.actual))}</td><td /><td /></tr>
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

/** The income this budget hands out, and how much of it is planned and spent. */
function Income({ view, period, now }: { view: BudgetView; period: BudgetPeriod; now: IsoDate }) {
  const past = view.end < now, future = view.start > now
  const plan = allocation(view)
  const received = sum(view.income, (l) => l.actual), spent = sum(view.expenses, (l) => l.actual)
  const income = past ? Math.max(0, received) : plan.income
  const left = income - plan.budgeted, unspent = income - spent
  const of = (value: Cents) => income > 0 ? `${percent(value / income, 0)} of income` : ''
  const bar = (label: string, value: Cents, color: string) => <div className={`meter ${value - income >= 50 ? 'over' : color}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={income / 100} aria-valuenow={value / 100}><i style={{ width: `${income > 0 ? Math.min(100, Math.max(0, value / income * 100)) : value > 0 ? 100 : 0}%` }} /></div>
  return (
    <Panel>
      <div className="an-lead">
        <div className="an-side">
          <Stat hero label="Total income" value={money(income)}
            note={past ? 'What came in' : income === 0 ? 'Type what you expect to earn in the list below' : future ? 'Expected' : `${money(received)} received so far`} />
        </div>
        <div className="an-shares">
          <div>
            <div className="row spread"><span><b>{money(plan.budgeted)}</b> <span className="muted">budgeted{income > 0 && `, ${of(plan.budgeted)}`}</span></span>
              <b className={isOver(left) ? 'loss' : ''}>{isOver(left) ? `${money(-left)} more than your income` : past ? `${money(left)} not budgeted` : left < 50 ? 'All of it budgeted' : `${money(left)} left to budget`}</b></div>
            {bar('Share of income budgeted', plan.budgeted, 'planned')}
          </div>
          {!future && <div>
            <div className="row spread"><span><b>{money(spent)}</b> <span className="muted">spent{income > 0 && `, ${of(spent)}`}</span></span>
              <b className={isOver(unspent) ? 'loss' : ''}>{isOver(unspent) ? `${money(-unspent)} more than your income` : `${money(unspent)} not spent`}</b></div>
            {bar('Share of income spent', spent, '')}
          </div>}
          {!past && isOver(left) && <p className="small muted">Lower some categories, or raise your income if it is really higher.</p>}
        </div>
      </div>
    </Panel>
  )
}

function Lead({ view, period, now, usualShare, unplanned }: { view: BudgetView; period: BudgetPeriod; now: IsoDate; usualShare: number | null; unplanned: Cents }) {
  const total = sum(view.expenses, room), carried = sum(view.expenses, (l) => l.rollover), spent = sum(view.expenses, (l) => l.actual), left = total - spent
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
          <Stat label={left < 0 ? 'Over budget' : past ? 'Left in your budgets' : 'Left to spend in your budgets'} value={money(Math.abs(left))}
            note={past ? undefined : future ? `Planned for ${period === 'month' ? monthName(view.start) : 'the week'}` : left > 0 ? `${daysLeft === 1 ? 'Last day' : `${daysLeft} days left`}, about ${money(left / daysLeft)} a day` : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`} />
        </div>
        <div className="an-pace">
          <div className="row spread"><span><b>{money(spent)}</b> <span className="muted">spent of {money(total)}{Math.abs(carried) >= 50 && (carried > 0 ? `, with ${money(carried)} carried over from before` : `, after ${money(-carried)} overspent before`)}</span></span>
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

type Figure = [amount: Cents, label: string]

/** The totals of everything under Income or Expenditures. */
function SectionRow({ name, actual, budget, carried = 0, left }: { name: string; actual: Figure; budget: Figure; carried?: Cents; left: Figure | false }) {
  const cell = ([amount, label]: Figure) => <><b>{money(amount)}</b><span className="small muted">{label}</span></>
  return <tr className="section"><th scope="rowgroup" colSpan={2}>{name}</th><td className="r">{cell(actual)}</td><td className="r">{cell(budget)}<Carried amount={carried} /></td><td className={`r ${left && left[1] === 'over' ? 'loss' : ''}`}>{left && cell(left)}</td></tr>
}

function GroupRow({ name, actual, budget, carried, locked }: { name: string; actual: Cents; budget: Cents; carried: Cents; locked: boolean }) {
  return <tr className="group"><th scope="rowgroup" colSpan={2}>{name}</th><td className="r">{money(actual)}</td><td className="r">{money(budget)}<Carried amount={carried} /></td><td className="r">{leftText(budget + carried - actual, false, locked)}</td></tr>
}

const Carried = ({ amount }: { amount: Cents }) => amount !== 0 && <div className={`small carried ${amount < 0 ? 'loss' : 'muted'}`}>{money(amount)} carried in</div>

function Line({ line, kind, period, locked, limit, onOpen }: { line: BudgetLine; kind: 'expense' | 'income'; period: BudgetPeriod; locked: boolean; limit: Cents; onOpen: () => void }) {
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
  const income = kind === 'income', assumed = income && !locked && !line.isSet ? expectedIncome(line) : 0
  const total = assumed || room(line), left = total - line.actual, usualAmount = usual(line)
  const close = () => { save.reset(); setDraft(null) }
  const store = (amount: Cents, rollsOver: boolean) => save.mutate([{ categoryId: category.id, period, amount, rollsOver }], { onSuccess: () => setDraft(null) })
  const commit = () => {
    const input = cell.current?.querySelector('input')
    if (!draft || save.isPending || input?.getAttribute('aria-invalid') === 'true') return
    const amount = input?.value.trim() === '' ? 0 : draft.amount
    if (amount === (line.budget || assumed) && draft.rollsOver === line.rollsOver) close()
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
          {!income && usualAmount === 0 && limit > 0 && <span>Up to {money(limit)}</span>}
          {kind === 'expense' && <label>Carry over what is left<Switch label="Carry over what is left" checked={draft.rollsOver} onChange={(rollsOver) => setDraft({ ...draft, rollsOver })} /></label>}
        </div>
      ) : hasBudget(line) || assumed > 0 ? <div className={`meter ${kind === 'income' ? 'whole' : isOver(left) ? 'over' : ''}`} role="meter" aria-label={`${category.name} ${kind === 'income' ? 'received' : 'spent'}`} aria-valuemin={0} aria-valuemax={Math.max(0, total) / 100} aria-valuenow={line.actual / 100}><i style={{ width: `${Math.min(100, Math.max(0, share * 100))}%` }} /></div>
        : usualAmount > 0 && !locked ? <span className="small muted">Usually {money(usualAmount)} <button type="button" className="an-text-btn" disabled={save.isPending} aria-label={`Use ${money(usualAmount)} for ${category.name}`} onClick={() => store(usualAmount, line.rollsOver)}>Use it</button>{save.error && <span className="loss" role="alert"> {save.error.message}</span>}</span> : null}</td>
      <td className="r">{money(line.actual)}</td>
      <td className="r">{editing
        ? <span ref={cell} className="an-editor" onKeyDown={(e) => { if (e.key === 'Enter') { refocus.current = true; commit() } }}><NumberInput unit="cents" min={0} label={`Budget for ${category.name}`} value={draft.amount} onChange={(amount) => setDraft({ ...draft, amount })} /></span>
        : locked ? (line.budget ? money(line.budget) : '') : <button ref={button} type="button" className={`an-amount-btn ${line.budget ? '' : 'unset'}`} aria-label={`Budget for ${category.name}, ${line.budget ? money(line.budget) : assumed ? `${money(assumed)} assumed` : 'not set'}`} onClick={() => setDraft({ amount: line.budget || assumed, rollsOver: line.rollsOver })}>{line.budget || assumed ? money(line.budget || assumed) : income && line.isSet ? money(0) : 'Set'}</button>}
        {!editing && <Carried amount={line.rollover} />}</td>
      <td className="r">{total !== 0 ? leftText(left, kind === 'income', locked) : ''}</td>
    </tr>
  )
}
