import './Debts.css'
import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import type { Cents, Debt, DebtTerms, UnseenLoan } from '@shared/types'
import { Button, Empty, ErrorNote, Field, Legend, LineChart, Meter, NumberInput, Page, Panel, Stat, Switch } from '@ui'
import { useApi, useChange } from '../data'
import { addDays, addMonths, dollars, fullDate, money, monthName, percent, shortDate, today } from '../format'
import { useNav } from '../nav'
import { AddAccount } from './Accounts'
import { ConnectBank } from './AccountsConnect'
import { timeLabels } from './CashFlow.periods'
import { planPayoff, type PlanDebt, type Strategy } from './Debts.payoff'

const NO_TERMS: DebtTerms = {}
/** Where typed rates were kept before 0.2, outside the encrypted data. */
const OLD_KEY = 'debts'
function readOld(): DebtTerms {
  try { const value: unknown = JSON.parse(localStorage.getItem(OLD_KEY) ?? '{}'); return value && typeof value === 'object' ? (value as DebtTerms) : {} } catch { return {} }
}
const kindNames: Record<Debt['type'], string> = { 'credit card': 'Credit card', 'student loan': 'Student loan', mortgage: 'Mortgage', 'auto loan': 'Auto loan', other: 'Loan' }
const strategies = [{ value: 'rate', label: 'Highest rate first' }, { value: 'balance', label: 'Smallest balance first' }] as const

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const duration = (months: number) => [months >= 12 ? count(Math.floor(months / 12), 'year') : '', months % 12 ? count(months % 12, 'month') : ''].filter(Boolean).join(' and ')

const loanSubtype: Record<UnseenLoan['type'], string> = { 'student loan': 'student', mortgage: 'mortgage', 'auto loan': 'auto', other: 'personal' }
const loanName: Record<UnseenLoan['type'], string> = { 'student loan': 'a student loan', mortgage: 'a mortgage', 'auto loan': 'an auto loan', other: 'a loan' }

function UnseenLoans() {
  const loans = useApi('listUnseenLoans').data ?? []
  const ignore = useChange('ignoreUnseenLoan')
  const [adding, setAdding] = useState<UnseenLoan | null>(null), [connecting, setConnecting] = useState(false)
  return (
    <>
      {loans.map((l) => (
        <div className="notice" key={l.type}>
          <p>You paid {l.merchant} {money(l.paid)} on {shortDate(l.date)}, which looks like {loanName[l.type]}. What you still owe is not here, because only the payment reaches your connected banks.</p>
          <div className="row wrap" style={{ marginTop: 8 }}>
            <Button size="sm" onClick={() => setAdding(l)}>Add the loan by hand</Button>
            <Button size="sm" onClick={() => setConnecting(true)}>Connect the lender</Button>
            <Button size="sm" look="quiet" disabled={ignore.isPending} onClick={() => ignore.mutate([l.type])}>Don't show this</Button>
          </div>
          <ErrorNote error={ignore.error} />
        </div>
      ))}
      {adding && <AddAccount onClose={() => setAdding(null)} start={{ name: adding.merchant, kind: 'loan', subtype: loanSubtype[adding.type] }} />}
      {connecting && <ConnectBank onClose={() => setConnecting(false)} />}
    </>
  )
}

export function Debts() {
  const { go } = useNav()
  const now = today()
  const query = useApi('listDebts')
  const [extra, setExtra] = useState<Cents>(20_000)
  const [strategy, setStrategy] = useState<Exclude<Strategy, 'minimums'>>('rate')
  const terms = useApi('getDebtTerms'), saveTerms = useChange('saveDebtTerms')
  const [edited, setEdited] = useState<DebtTerms | null>(null)
  const typed = edited ?? terms.data ?? NO_TERMS
  const [included, setIncluded] = useState<Record<string, boolean>>({})
  const settledExtra = useDeferredValue(extra)
  const all = query.data
  const inPlan = (d: Debt) => included[d.accountId] ?? (d.type !== 'mortgage' || !all?.some((o) => o.type !== 'mortgage' && o.owed > 0))
  const plan = useMemo(() => {
    const chosen = (all ?? []).filter((d) => d.owed > 0 && inPlan(d)).map((d): PlanDebt => ({ id: d.accountId, name: d.name, balance: d.owed, apr: d.apr ?? typed[d.accountId]?.apr ?? 0, minimum: d.minimumPayment ?? typed[d.accountId]?.minimum ?? 0 }))
    return { chosen, ours: planPayoff(chosen, settledExtra, strategy), other: planPayoff(chosen, settledExtra, strategy === 'rate' ? 'balance' : 'rate'), least: planPayoff(chosen, 0, 'minimums') }
  }, [all, typed, included, settledExtra, strategy])
  const store = (next: DebtTerms, after?: () => void) => { setEdited(next); saveTerms.mutate([next], { onSuccess: after }) }
  useEffect(() => {
    if (!all || !terms.data) return
    const old = readOld(), ids = all.map((d) => d.accountId).filter((id) => old[id])
    if (!ids.length) return
    const rest = Object.fromEntries(Object.entries(old).filter(([id]) => !ids.includes(id)))
    store({ ...Object.fromEntries(ids.map((id) => [id, old[id]!])), ...terms.data }, () => Object.keys(rest).length ? localStorage.setItem(OLD_KEY, JSON.stringify(rest)) : localStorage.removeItem(OLD_KEY))
  }, [all, terms.data])
  if (!all || !terms.data) return <Page title="Debts"><ErrorNote error={query.error ?? terms.error} /></Page>

  const debts = all.filter((d) => d.owed > 0).sort((a, b) => b.owed - a.owed)
  if (!debts.length) return <Page title="Debts"><ErrorNote error={query.error} /><UnseenLoans /><Panel><Empty title="Nothing owed" action={<Button onClick={() => go('accounts')}>Go to accounts</Button>}>Connect a card or a loan, or add one by hand, and its balance, rate and due date will show here.</Empty></Panel></Page>

  const { chosen, ours, other, least } = plan
  const type = (id: string, patch: DebtTerms[string]) => store({ ...typed, [id]: { ...typed[id], ...patch } })
  const total = debts.reduce((t, d) => t + d.owed, 0)
  const cards = debts.filter((d) => d.type === 'credit card' && d.creditLimit), limit = cards.reduce((t, d) => t + (d.creditLimit ?? 0), 0), onCards = cards.reduce((t, d) => t + d.owed, 0)
  const yearly = chosen.reduce((t, d) => t + d.balance * d.apr, 0)
  const unknown = debts.filter((d) => inPlan(d) && ((d.apr ?? typed[d.accountId]?.apr) === undefined || (d.minimumPayment ?? typed[d.accountId]?.minimum) === undefined))
  const length = Math.min(360, Math.max(ours.balances.length, least.months === null ? Math.max(120, ours.balances.length) : least.balances.length))
  const points = (balances: Cents[]) => Array.from({ length }, (_, i) => (i < balances.length ? (balances[i] ?? 0) / 100 : null))
  const months = Array.from({ length }, (_, i) => addMonths(now, i))
  const saved = least.months !== null && ours.months !== null ? least.interest - ours.interest : null
  const paidMonth = new Map(ours.paidOff.map((d) => [d.id, d.month]))
  const difference = ours.months !== null && other.months !== null ? other.interest - ours.interest : 0
  const sooner = least.months !== null && ours.months !== null ? least.months - ours.months : 0
  return (
    <Page title="Debts">
      <ErrorNote error={query.error} />
      <UnseenLoans />
      <Panel>
        <div className="an-lead">
          <div className="an-side">
            <Stat hero label="Total owed" value={money(total)} note={limit > 0 ? `${percent(onCards / limit, 0)} of your card limits in use` : undefined} />
            <div className="an-plan-box">
              <Field label="Extra each month" hint={`On top of ${money(chosen.reduce((t, d) => t + d.minimum, 0))} in minimum payments`}><NumberInput unit="cents" min={0} max={100_000_000} value={extra} onChange={setExtra} /></Field>
              <input className="slider" type="range" aria-label="Extra each month" min={0} max={200_000} step={2_500} value={Math.min(extra, 200_000)} onChange={(e) => setExtra(Number(e.target.value))} />
              <div className="field"><span className="label">Where the extra goes</span><div className="stack" role="radiogroup" aria-label="Where the extra goes" style={{ gap: 6 }}>{strategies.map((s) => <label key={s.value} className="row" style={{ cursor: 'pointer' }}><input type="radio" name="strategy" style={{ accentColor: 'var(--action)', margin: 0 }} checked={strategy === s.value} onChange={() => setStrategy(s.value)} />{s.label}</label>)}</div></div>
            </div>
          </div>
          <div className="stack">
            <div className="an-plan-says" aria-live="polite">
              {!chosen.length ? <p className="muted">Turn on at least one debt below to plan its payoff.</p> : ours.months === null ? <div><div className="value">Not paid off at this rate</div><div className="small muted">The payments do not cover the interest. Raise the extra amount.</div></div> : <>
                <div data-testid="debt-free"><div className="muted">Debt free</div><div className="value">{monthName(addMonths(now, ours.months))}</div><div className="small muted">{sooner > 0 ? `${duration(sooner)} sooner than paying the minimums` : least.months === null ? 'The minimums alone would never finish' : 'The same as paying the minimums'}</div></div>
                <div data-testid="interest-saved"><div className="muted">{saved === null ? 'Interest to pay' : 'Interest saved'}</div><div className="value">{money(saved ?? ours.interest)}</div><div className="small muted">{saved === null ? 'until everything is paid' : `${money(ours.interest)} of interest still to pay`}</div></div>
                <div><div className="muted">Interest now</div><div className="value">{money(yearly / 12)}</div><div className="small muted">a month at today's balances</div></div></>}
            </div>
            <Legend items={[{ name: 'With the extra', color: 'var(--c1)', line: true }, { name: 'Minimum payments only', color: 'var(--c-other)', line: true }]} />
            <LineChart ariaLabel="Balance owed over time" height={250} fromZero labels={timeLabels(months, 9)} tickEvery={1}
              series={[{ name: 'Minimum payments only', color: 'var(--c-other)', values: points(least.balances) }, { name: 'With the extra', color: 'var(--c1)', values: points(ours.balances), fill: true }]}
              tipTitle={(i) => monthName(months[i] ?? now)} tipFormat={dollars} />
            <p className="small muted">
              {difference > 100 ? `This order costs ${money(difference)} less interest than ${strategy === 'rate' ? 'smallest balance first' : 'highest rate first'}.` : difference < -100 ? `Highest rate first would cost ${money(-difference)} less interest. This order clears a whole debt sooner.` : 'Both orders cost about the same interest here.'}
              {' '}Assumes no new charges and minimums that stay as they are today.{unknown.length > 0 && ` ${unknown.map((d) => d.name).join(' and ')} ${unknown.length === 1 ? 'is' : 'are'} missing a rate or a minimum, counted as zero until you type it in below.`}
            </p>
          </div>
        </div>
      </Panel>
      <Panel flush title="What you owe">
        <table className="table an-debt-table">
          <thead><tr><th>Debt</th><th className="r">Owed</th><th className="r">Rate</th><th className="r">Minimum</th><th>Due</th><th>Limit used</th><th>Paid off</th><th className="r">In plan</th></tr></thead>
          <tbody>{debts.map((d) => {
            const month = paidMonth.get(d.accountId)
            return (
              <tr key={d.accountId}>
                <td><b style={{ fontWeight: 600 }}>{d.name}</b><div className="small muted">{[d.name.toLowerCase() === kindNames[d.type].toLowerCase() ? '' : kindNames[d.type], d.originalPrincipal ? `${percent(Math.max(0, 1 - d.owed / d.originalPrincipal), 0)} of ${money(d.originalPrincipal)} paid` : '', d.ytdInterest ? `${money(d.ytdInterest)} interest this year` : ''].filter(Boolean).join(', ')}</div></td>
                <td className="r"><b>{money(d.owed)}</b></td>
                <td className="r">{d.apr !== null ? percent(d.apr, 2) : <span className="an-rate-input"><NumberInput unit="percent" min={0} max={1} label={`Yearly rate for ${d.name}`} value={typed[d.accountId]?.apr ?? null} onChange={(apr) => type(d.accountId, { apr })} /></span>}</td>
                <td className="r">{d.minimumPayment !== null ? money(d.minimumPayment) : <span className="an-rate-input"><NumberInput unit="cents" min={0} label={`Minimum payment for ${d.name}`} value={typed[d.accountId]?.minimum ?? null} onChange={(minimum) => type(d.accountId, { minimum })} /></span>}</td>
                <td>{d.isOverdue ? <span className="tag bad">Overdue</span> : !d.nextDueDate ? <span className="faint">Not known</span> : d.nextDueDate <= addDays(now, 7) && d.nextDueDate >= now ? <span className="tag warn" title={fullDate(d.nextDueDate)}>{d.nextDueDate === now ? 'Today' : shortDate(d.nextDueDate)}</span> : shortDate(d.nextDueDate)}</td>
                <td>{d.creditLimit ? <span className="num">{percent(d.owed / d.creditLimit, 0)}<span className="an-use-bar"><Meter label={`${d.name} limit used`} value={d.owed / 100} max={d.creditLimit / 100} /></span></span> : ''}</td>
                <td>{!inPlan(d) ? <span className="faint">Left out</span> : month ? monthName(addMonths(now, month)).replace(/^(\w{3})\w*/, '$1') : 'Never'}</td>
                <td className="r"><Switch label={`Plan the payoff of ${d.name}`} checked={inPlan(d)} onChange={(on) => setIncluded({ ...included, [d.accountId]: on })} /></td>
              </tr>
            )
          })}</tbody>
        </table>
      </Panel>
    </Page>
  )
}
