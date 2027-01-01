import { useMemo, useState } from 'react'
import type { Plan } from '@shared/plan'
import type { BudgetView, Category, Holding, Transaction } from '@shared/types'
import { planFromToday, project } from '@shared/project'
import { Button, Empty, ErrorNote, Legend, LineChart, Meter, Page, Panel } from '@ui'
import { APP_NAME } from '@shared/brand'
import { useApi } from '../data'
import { addDays, addMonths, dollars, money, monthEnd, monthName, monthStart, percent, shortDate, today } from '../format'
import { useNav } from '../nav'
import { overRange, useNetWorth } from './AccountsHistory'
import { ConnectBank } from './AccountsConnect'
import { useCategories } from './CategoryPicker'
import { Progress } from './HomeProgress'
import { expected, nextAmount, sumOf } from './RecurringDates'
import { TransactionDrawer } from './TransactionDrawer'
import { count, flowText } from './TransactionHelpers'
import './Home.css'

const dayOf = (date: string) => Number(date.slice(8))
const nameOfMonth = (date: string) => monthName(date).split(' ')[0] ?? ''

/** Spending so far for each day of a month, in dollars. */
function runningTotal(rows: Transaction[], byId: Map<string, Category>, start: string, days: number): number[] {
  const perDay = new Array<number>(days).fill(0)
  for (const t of rows) {
    if (t.date.slice(0, 7) !== start.slice(0, 7) || t.excluded || byId.get(t.categoryId)?.kind !== 'expense') continue
    perDay[dayOf(t.date) - 1] = (perDay[dayOf(t.date) - 1] ?? 0) - t.amount
  }
  let sum = 0
  return perDay.map((cents) => (sum += cents) / 100)
}

function MonthSpending({ rows, byId }: { rows: Transaction[]; byId: Map<string, Category> }) {
  const { go } = useNav()
  const now = today(), start = monthStart(now), before = addMonths(start, -1)
  const days = dayOf(monthEnd(now)), daysBefore = dayOf(monthEnd(before)), day = dayOf(now)
  const current = runningTotal(rows, byId, start, days), previous = runningTotal(rows, byId, before, daysBefore)
  const spent = current[day - 1] ?? 0, then = previous[Math.min(day, daysBefore) - 1] ?? 0
  const difference = Math.round(then - spent), length = Math.max(days, daysBefore)
  const thisName = nameOfMonth(now), lastName = nameOfMonth(before)
  return (
    <div>
      <div className="home-head"><h2>Spending in {thisName}</h2><button type="button" className="link" onClick={() => go('cashflow')}>See cash flow</button></div>
      <div className="home-lead">{dollars(spent)}</div>
      <p className="muted" style={{ marginBottom: 12 }}>{then === 0 ? `Nothing to compare with in ${lastName}.` : difference === 0 ? `The same as by this day in ${lastName}.` : `${dollars(Math.abs(difference))} ${difference > 0 ? 'less' : 'more'} than by this day in ${lastName}.`}</p>
      <LineChart ariaLabel={`Spending by day in ${thisName} and ${lastName}`} height={196} fromZero tickEvery={5} labels={Array.from({ length }, (_, i) => String(i + 1))} tipTitle={(i) => `Day ${i + 1}`} tipFormat={dollars}
        series={[
          { name: lastName, color: 'var(--c-other)', values: Array.from({ length }, (_, i) => previous[i] ?? null) },
          { name: thisName, color: 'var(--c1)', fill: true, values: Array.from({ length }, (_, i) => i < day ? current[i] ?? null : null) }
        ]} />
      <div style={{ marginTop: 8 }}><Legend items={[{ name: thisName, color: 'var(--c1)', line: true }, { name: lastName, color: 'var(--c-other)', line: true }]} /></div>
    </div>
  )
}

function BudgetLeft({ budget }: { budget: BudgetView }) {
  const { go } = useNav()
  const lines = budget.expenses.filter((l) => l.budget + l.rollover > 0)
  if (!lines.length) {
    return <div className="home-budget"><h2>Budget</h2><p className="muted">Set a monthly amount for the categories you care about and see here how much is left.</p><div><Button onClick={() => go('budget')}>Set a budget</Button></div></div>
  }
  const left = sumOf(lines.map((l) => l.budget + l.rollover - l.actual))
  const closest = [...lines].sort((a, b) => b.actual / (b.budget + b.rollover) - a.actual / (a.budget + a.rollover)).slice(0, 4)
  return (
    <div className="home-budget">
      <div>
        <div className="home-head"><h2>Budget</h2><button type="button" className="link" onClick={() => go('budget')}>See budget</button></div>
        <div className={`home-lead ${left < 0 ? 'loss' : ''}`}>{money(Math.abs(left))} {left < 0 ? 'over' : 'left'}</div>
        <p className="muted">{budget.daysLeft > 0 ? `${count(budget.daysLeft, 'day')} to go. ` : ''}The tightest categories:</p>
      </div>
      {closest.map(({ category, budget: amount, rollover, actual }) => {
        const limit = amount + rollover
        return (
          <button type="button" className="line" key={category.id} onClick={() => go('transactions', { categoryId: category.id, from: budget.start, to: budget.end })}>
            <span className="row spread"><span className="truncate"><span className="emoji">{category.emoji}</span> {category.name}</span><span className={`small num ${actual > limit ? 'loss' : 'muted'}`}>{actual > limit ? `${money(actual - limit)} over` : `${money(limit - actual)} left`}</span></span>
            <Meter value={actual} max={limit} label={`${category.name} budget`} />
          </button>
        )
      })}
    </div>
  )
}

/** The same fund held in two accounts moves once. */
function movers(holdings: Holding[]) {
  const byName = new Map<string, { name: string; ticker: string | null; value: number; change: number }>()
  for (const h of holdings) {
    if (h.dayChange === null || h.assetClass === 'cash') continue
    const key = h.ticker ?? h.name, seen = byName.get(key)
    byName.set(key, { name: h.name, ticker: h.ticker, value: (seen?.value ?? 0) + h.value, change: (seen?.change ?? 0) + h.dayChange })
  }
  return [...byName.values()].filter((m) => m.change !== 0).map((m) => ({ ...m, share: m.change / (m.value - m.change || 1) })).sort((a, b) => Math.abs(b.share) - Math.abs(a.share)).slice(0, 4)
}

function PlanLine({ saved }: { saved: Plan | undefined }) {
  const { go } = useNav()
  const seed = useApi('getPlanSeed').data
  const plan = useMemo(() => saved && seed && planFromToday(saved, seed.start, today()), [saved, seed])
  const result = useMemo(() => { try { return plan ? project(plan, null) : null } catch { return null } }, [plan])
  if (!plan || !result) return null
  const { summary, years } = result
  const retire = years.find((y) => y.age === plan.assumptions.retirementAge)
  const text = summary.runsOutAt !== null ? `Your plan runs short of money at ${summary.runsOutAt}.`
    : summary.workOptionalAt !== null ? `On your plan, work becomes optional at ${summary.workOptionalAt}.`
      : retire ? `On your plan, you retire at ${retire.age} with ${dollars(retire.netWorth * retire.toToday)} in today's money.` : null
  return text && <div className="home-plan"><span>{text}</span><button type="button" className="link" onClick={() => go('plan')}>Open your life plan</button></div>
}

const nearDay = (date: string) => date === today() ? 'Today' : date === addDays(today(), 1) ? 'Tomorrow' : shortDate(date)

export function Home() {
  const [connecting, setConnecting] = useState(false)
  return <><HomePage onConnect={() => setConnecting(true)} />{connecting && <ConnectBank onClose={() => setConnecting(false)} />}</>
}

function HomePage({ onConnect }: { onConnect: () => void }) {
  const { go } = useNav()
  const now = today()
  const worth = useNetWorth('1Y')
  const accounts = useApi('listAccounts')
  const { byId, ready, error: categoryError } = useCategories()
  const recent = useApi('listTransactions', { from: addMonths(monthStart(now), -1), to: now })
  const latest = useApi('listTransactions', { limit: 7 })
  const waiting = useApi('listTransactions', { unreviewedOnly: true, limit: 1 })
  const budget = useApi('getBudget', { period: 'month', start: monthStart(now) })
  const recurring = useApi('listRecurring')
  const portfolio = useApi('getPortfolio')
  const goals = useApi('listGoals')
  const plans = useApi('listPlans')
  const [open, setOpen] = useState<Transaction | null>(null)
  const errors = [worth.error, accounts.error, categoryError, recent.error, latest.error, waiting.error, budget.error, recurring.error, portfolio.error, goals.error, plans.error].filter((e) => e !== null)
  const error = errors[0] ?? null
  const loaded = worth.ready && accounts.data && ready && recent.data && latest.data && waiting.data && (budget.data || budget.error) && (recurring.data || recurring.error) && (portfolio.data || portfolio.error) && (goals.data || goals.error) && (plans.data || plans.error)
  if (!loaded || !accounts.data || !recent.data || !latest.data || !waiting.data) return <div className="inner"><ErrorNote error={error} /></div>

  if (!accounts.data.length) {
    return (
      <Page title="Home">
        <Panel><Empty title="Start with your accounts" action={<div className="row"><Button look="primary" onClick={onConnect}>Connect a bank</Button><Button onClick={() => go('accounts')}>Add one by hand</Button></div>}>Connect a bank to see your net worth, spending and bills here. To look around first, turn on the demo data in Settings.</Empty></Panel>
      </Page>
    )
  }
  const net = sumOf(accounts.data.filter((a) => !a.hidden).map((a) => a.balance))
  const bills = expected(recurring.data ?? [], now, addDays(now, 14)).filter((e) => e.item.amount < 0)
  const moved = movers(portfolio.data?.holdings ?? [])
  const dayChange = sumOf((portfolio.data?.holdings ?? []).map((h) => h.dayChange ?? 0))

  return (
    <div className="inner">
      <section className="home-top">
        <div className="home-worth">
          <div>
            <h1>Net worth</h1>
            <button type="button" className="figure" aria-label={`${money(net)}. See accounts`} onClick={() => go('accounts')}>{money(net)}</button>
            <div>{worth.change === 0 ? 'No change' : `${worth.change > 0 ? 'Up' : 'Down'} ${money(Math.abs(worth.change))}`}{worth.changeShare !== null && worth.change !== 0 && ` (${percent(Math.abs(worth.changeShare))})`} <span className="muted">{overRange[worth.range]}</span></div>
          </div>
          <div>{worth.control}</div>
        </div>
        {worth.points.length > 1
          ? <LineChart ariaLabel={`Net worth ${overRange[worth.range]}`} height={228} labels={worth.labels} tipTitle={worth.titles} tipFormat={dollars} series={[{ name: 'Net worth', color: 'var(--on-petrol)', fill: true, values: worth.points.map((p) => p.net / 100) }]} />
          : <p className="muted">The line starts once there are balances from two days.</p>}
        <PlanLine saved={plans.data?.[0]} />
      </section>
      <ErrorNote error={error} />

      <Panel><div className="home-month"><MonthSpending rows={recent.data.rows} byId={byId} />{budget.data && <BudgetLeft budget={budget.data} />}</div></Panel>

      <div className="cols">
        <div className="w7 stack home-stack">
        <Panel flush className="home-recent" title="Recent transactions" actions={waiting.data.total > 0 ? <button type="button" className="link" onClick={() => go('transactions', { needsReview: '1' })}>{count(waiting.data.total, 'needs review', 'need review')}</button> : <button type="button" className="link" onClick={() => go('transactions')}>See all</button>}>
          <div style={{ marginTop: 10 }}>
            {latest.data.rows.map((t) => {
              const category = byId.get(t.categoryId)
              return (
                <button type="button" className="home-tx" key={t.id} onClick={() => setOpen(t)}>
                  <span className="emoji">{category?.emoji}</span>
                  <span className="grow"><span className="truncate" style={{ display: 'block', fontWeight: 550 }}>{t.merchant}{!t.reviewed && <i className="tx-dot on" role="img" aria-label="Needs review" title="Needs review" />}</span><span className="small faint">{category?.name}, {nearDay(t.date).replace('Today', 'today')}</span></span>
                  <span className={`num ${t.amount > 0 ? 'gain' : ''}`}>{flowText(t.amount)}</span>
                </button>
              )
            })}
            {!latest.data.rows.length && <p className="muted" style={{ padding: '4px 20px 18px' }}>Nothing yet. Transactions show up here after you connect a bank.</p>}
          </div>
        </Panel>
        <section className="home-open">
          <div className="home-head"><h2>Investments</h2><button type="button" className="link" onClick={() => go('investments')}>See investments</button></div>
          {moved.length
            ? <><p className="muted" style={{ marginBottom: 8 }}>{dayChange >= 0 ? 'Up' : 'Down'} {money(Math.abs(dayChange))} since the last close. These moved the most:</p>
                {moved.map((m) => <button type="button" className="home-row" key={m.ticker ?? m.name} onClick={() => go('investments')}><span className="truncate"><b>{m.ticker ?? m.name}</b>{m.ticker && <span className="muted"> {m.name}</span>}</span><span className="r muted">{money(m.value)}</span><span className={`r ${m.change > 0 ? 'gain' : 'loss'}`}>{m.change > 0 ? '+' : ''}{percent(m.share)}</span></button>)}</>
            : <p className="muted">No price changes to show. Connect a brokerage or retirement account to follow it here.</p>}
        </section>
        </div>
        <div className="w5 stack home-stack">
        <Panel title="Bills in the next two weeks" actions={<button type="button" className="link" onClick={() => go('recurring')}>See all</button>}>
          {bills.length
            ? <>
                <p className="muted" style={{ marginBottom: 10 }}>{count(bills.length, 'charge')}, {money(Math.abs(sumOf(bills.map((b) => nextAmount(b.item)))))} in total.</p>
                <ul className="home-bills">{bills.slice(0, 7).map((b) => <li key={b.item.id + b.date}><span className="small muted">{b.late ? <span className="loss">Late</span> : nearDay(b.date)}</span><span className="emoji">{byId.get(b.item.categoryId)?.emoji}</span><button type="button" className="link truncate" style={{ color: 'inherit', fontWeight: 500 }} onClick={() => go('transactions', { recurringId: b.item.id })}>{b.item.merchant}</button><span className="num">{flowText(nextAmount(b.item))}</span></li>)}</ul>
                {bills.length > 7 && <button type="button" className="link" style={{ marginTop: 8 }} onClick={() => go('recurring')}>{bills.length - 7} more</button>}
              </>
            : <p className="muted">Nothing is due. Bills appear here once {APP_NAME} has seen them repeat.</p>}
        </Panel>
          <section className="home-open">
            <div className="home-head"><h2>Goals</h2><button type="button" className="link" onClick={() => go('goals')}>See goals</button></div>
            {goals.data?.length
              ? goals.data.slice(0, 4).map((g) => <button type="button" className="home-row home-goal" key={g.id} onClick={() => go('goals')}><span className="row spread"><span className="truncate"><span className="emoji">{g.emoji}</span> {g.name}</span><span className="num small"><b>{money(g.saved)}</b> <span className="muted">of {money(g.target)}</span></span></span><Progress value={g.saved} max={g.target} label={`${g.name} progress`} /></button>)
              : <p className="muted">No goals yet. Add one to track a down payment, a trip or an emergency fund.</p>}
          </section>
        </div>
      </div>
      {open && <TransactionDrawer transaction={open} onClose={() => setOpen(null)} />}
    </div>
  )
}
