import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { Cadence, Recurring as Item, Transaction } from '@shared/types'
import { Button, Empty, ErrorNote, Page, Panel, Segmented } from '@ui'
import { APP_NAME } from '@shared/brand'
import { useApi, useChange } from '../data'
import { addDays, addMonths, fullDate, money, moneyExact, monthEnd, monthName, monthStart, shortDate, today } from '../format'
import { useNav } from '../nav'
import { Progress } from './HomeProgress'
import { Popover, useCategories } from './CategoryPicker'
import { cadenceList, cadences, expected, kindOf, nextAmount, perYear, sumOf, type RecurringKind } from './RecurringDates'
import { count, flowText } from './TransactionHelpers'
import './Recurring.css'

const kindNames: Record<RecurringKind, string> = { bill: 'Bills', subscription: 'Subscriptions', income: 'Income' }
const kindOrder: RecurringKind[] = ['bill', 'subscription', 'income']

function PriceChange({ item }: { item: Item }) {
  if (!item.priceChange) return null
  const from = Math.abs(item.priceChange.from), to = Math.abs(item.priceChange.to), up = to > from
  const good = item.amount > 0 ? up : !up
  return <span className={`tag ${good ? 'good' : 'warn'}`}>{up ? 'Up' : 'Down'} {moneyExact(Math.abs(to - from))} from {moneyExact(from)}</span>
}

function CadenceSelect({ item, className = '' }: { item: Item; className?: string }) {
  const update = useChange('updateRecurring')
  return (
    <select className={`input ${className}`} aria-label={`How often ${item.merchant} repeats`} value={item.cadence} disabled={update.isPending}
      onChange={(e) => update.mutate([{ id: item.id, cadence: e.target.value as Cadence }])}>
      {cadenceList.map((c) => <option key={c} value={c}>{cadences[c].name}</option>)}
    </select>
  )
}

interface Entry { key: string; item: Item; date: string; amount: number; state: 'paid' | 'late' | 'due' }

function Calendar({ items, month, onMonth }: { items: Item[]; month: string; onMonth: (month: string) => void }) {
  const { byId } = useCategories()
  const { go } = useNav()
  const update = useChange('updateRecurring')
  const [open, setOpen] = useState<{ entry: Entry; anchor: HTMLElement } | null>(null)
  const now = today(), end = monthEnd(month)
  const paid = useApi('listTransactions', { from: month, to: end })
  const days = useMemo(() => {
    const byItem = new Map(items.map((i) => [i.id, i]))
    const entries: Entry[] = (paid.data?.rows ?? []).flatMap((t: Transaction) => {
      const item = t.recurringId ? byItem.get(t.recurringId) : undefined
      return item && t.date >= month && t.date <= end ? [{ key: t.id, item, date: t.date, amount: t.amount, state: 'paid' as const }] : []
    })
    for (const e of expected(items, now, end)) if (e.date >= month) entries.push({ key: `${e.item.id}-${e.date}`, item: e.item, date: e.date, amount: nextAmount(e.item), state: e.late ? 'late' : 'due' })
    const lead = new Date(`${month}T12:00:00`).getDay(), total = Math.ceil((lead + Number(end.slice(8))) / 7) * 7
    return Array.from({ length: total }, (_, i) => { const date = addDays(month, i - lead); return { date, entries: entries.filter((e) => e.date === date) } })
  }, [items, paid.data, month, end, now])
  const status = { paid: 'Went through', late: 'Expected, not seen yet', due: 'Expected' }
  return (
    <Panel flush title={monthName(month)} actions={<>
      {month !== monthStart(now) && <Button size="sm" look="quiet" onClick={() => onMonth(monthStart(now))}>This month</Button>}
      <Button size="sm" icon look="quiet" aria-label="Previous month" onClick={() => onMonth(addMonths(month, -1))}><ChevronLeft size={17} /></Button>
      <Button size="sm" icon look="quiet" aria-label="Next month" onClick={() => onMonth(addMonths(month, 1))}><ChevronRight size={17} /></Button>
    </>}>
      <ErrorNote error={paid.error ?? update.error} />
      <div className="cal">
        <div className="cal-head">{['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d) => <span key={d}>{d.slice(0, 3)}</span>)}</div>
        <div className="cal-grid">
          {days.map(({ date, entries }) => (
            <div key={date} className={`cal-day ${date.slice(0, 7) !== month.slice(0, 7) ? 'off' : ''} ${date === now ? 'today' : ''}`}>
              <time dateTime={date}>{Number(date.slice(8))}</time>
              {entries.map((e) => (
                <button type="button" key={e.key} className={`cal-item ${e.state} ${e.amount > 0 ? 'income' : ''} ${e.item.status === 'detected' && e.state !== 'paid' ? 'unsure' : ''}`} title={`${e.item.merchant} ${flowText(e.amount)}. ${status[e.state]}.`} onClick={(ev) => setOpen({ entry: e, anchor: ev.currentTarget })}>
                  <span className="emoji">{byId.get(e.item.categoryId)?.emoji}</span><span className="who truncate">{e.item.merchant}</span><span className="amt num">{money(Math.abs(e.amount))}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
      {open && (
        <Popover anchor={open.anchor} label={open.entry.item.merchant} width={290} onClose={() => setOpen(null)}>
          <div className="pop-body">
            <div><div className="row spread"><b className="truncate">{open.entry.item.merchant}</b><b className="num">{flowText(open.entry.amount)}</b></div><div className="small muted">{status[open.entry.state]} {fullDate(open.entry.date)}</div></div>
            <PriceChange item={open.entry.item} />
            <CadenceSelect item={items.find((i) => i.id === open.entry.item.id) ?? open.entry.item} />
            <div className="row spread">
              <button type="button" className="link" onClick={() => go('transactions', { recurringId: open.entry.item.id })}>See its {count(open.entry.item.occurrences, 'charge')}</button>
              <Button size="sm" look="quiet" onClick={() => { update.mutate([{ id: open.entry.item.id, status: 'dismissed' }]); setOpen(null) }}>Not recurring</Button>
            </div>
          </div>
        </Popover>
      )}
    </Panel>
  )
}

function List({ items }: { items: Item[] }) {
  const { byId } = useCategories()
  const { go } = useNav()
  const update = useChange('updateRecurring')
  const now = today()
  return (
    <>
      <ErrorNote error={update.error} />
      {kindOrder.map((kind) => {
        const rows = items.filter((i) => kindOf(i, byId.get(i.categoryId)) === kind)
        return rows.length > 0 && (
          <Panel flush key={kind} title={kindNames[kind]} actions={<span className="muted num">{money(Math.abs(sumOf(rows.map(perYear)) / 12))} a month</span>}>
            <table className="table rec-list">
              <colgroup><col /><col className="next" /><col className="repeats" /><col className="amount" /><col className="year" /><col className="end" /></colgroup>
              <thead><tr><th>Name</th><th>Next</th><th>Repeats</th><th className="r">Amount</th><th className="r">Per year</th><th><span className="faint" /></th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id}>
                  <td><div className="rec-name"><span className="emoji">{byId.get(r.categoryId)?.emoji}</span><button type="button" className="link truncate" style={{ color: 'inherit' }} title={`See its ${count(r.occurrences, 'charge')}`} onClick={() => go('transactions', { recurringId: r.id })}>{r.merchant}</button><PriceChange item={r} />{r.status === 'detected' && <span className="tag">New</span>}</div></td>
                  <td>{r.nextDate < now ? <span className="tag warn">Expected {shortDate(r.nextDate)}</span> : <span className="num">{r.nextDate.slice(0, 4) === now.slice(0, 4) ? shortDate(r.nextDate) : fullDate(r.nextDate)}</span>}</td>
                  <td><CadenceSelect item={r} className="rec-select" /></td>
                  <td className="r">{flowText(nextAmount(r))}</td>
                  <td className="r">{money(Math.abs(perYear(r)))}</td>
                  <td className="r"><Button size="sm" icon look="quiet" aria-label={`${r.merchant} is not recurring`} title="Not recurring" onClick={() => update.mutate([{ id: r.id, status: 'dismissed' }])}><X size={15} /></Button></td>
                </tr>
              ))}</tbody>
            </table>
          </Panel>
        )
      })}
    </>
  )
}

export function Recurring() {
  const recurring = useApi('listRecurring')
  const { byId, ready, error: categoryError } = useCategories()
  const { go } = useNav()
  const now = today(), start = monthStart(now), end = monthEnd(now)
  const thisMonth = useApi('listTransactions', { from: start, to: end })
  const update = useChange('updateRecurring')
  const [view, setView] = useState<'calendar' | 'list'>('calendar')
  const [month, setMonth] = useState(start)
  const [allNew, setAllNew] = useState(false)
  const error = recurring.error ?? thisMonth.error ?? categoryError ?? update.error
  const items = useMemo(() => recurring.data?.filter((r) => r.status !== 'dismissed') ?? [], [recurring.data])
  if (!recurring.data || !ready || !thisMonth.data) return <Page title="Recurring"><ErrorNote error={error} /></Page>
  const dismissed = recurring.data.filter((r) => r.status === 'dismissed')
  if (!items.length && !dismissed.length) {
    return <Page title="Recurring"><ErrorNote error={error} /><Panel><Empty title="No recurring charges yet" action={<Button onClick={() => go('accounts')}>Go to accounts</Button>}>{APP_NAME} finds bills, subscriptions and paychecks on its own once an account has about three months of history.</Empty></Panel></Page>
  }
  const isOut = new Set(items.filter((i) => i.amount < 0).map((i) => i.id))
  const due = expected(items, now, end).filter((e) => e.item.amount < 0)
  const dueTotal = Math.abs(sumOf(due.map((e) => nextAmount(e.item))))
  const paidTotal = Math.abs(sumOf(thisMonth.data.rows.filter((t) => t.recurringId && isOut.has(t.recurringId)).map((t) => t.amount)))
  const fresh = items.filter((i) => i.status === 'detected')
  const yearly = kindOrder.map((kind) => ({ kind, total: Math.abs(sumOf(items.filter((i) => kindOf(i, byId.get(i.categoryId)) === kind).map(perYear))) }))
  const confirmAll = async () => { for (const i of fresh) await update.mutateAsync([{ id: i.id, status: 'confirmed' }]).catch(() => {}) }
  return (
    <Page title="Recurring" actions={<Segmented label="View" value={view} options={[{ value: 'calendar', label: 'Calendar' }, { value: 'list', label: 'List' }]} onChange={setView} />}>
      <ErrorNote error={error} />
      <Panel>
        <div className="rec-top">
          <div className="rec-due">
            <div className="muted">Still due in {monthName(now).split(' ')[0]}</div>
            <div className="value">{money(dueTotal)}</div>
            <div className="muted" style={{ marginBottom: 10 }}>{due.length ? `${count(due.length, 'charge')} to come. ` : 'Nothing more to come. '}{money(paidTotal)} paid so far.</div>
            <Progress value={paidTotal} max={paidTotal + dueTotal} label="Paid so far this month" />
          </div>
          <table className="table">
            <thead><tr><th>On average</th><th className="r">A month</th><th className="r">A year</th></tr></thead>
            <tbody>{yearly.map(({ kind, total }) => <tr key={kind}><td>{kindNames[kind]}</td><td className="r">{money(total / 12)}</td><td className="r">{money(total)}</td></tr>)}</tbody>
          </table>
        </div>
      </Panel>
      {fresh.length > 0 && (
        <Panel title={`${count(fresh.length, 'new one', 'new ones')} to check`} actions={fresh.length > 1 && <Button size="sm" disabled={update.isPending} onClick={() => void confirmAll()}>Confirm all</Button>}>
          <div className="rec-new">
            {fresh.slice(0, allNew ? undefined : 4).map((r) => (
              <div key={r.id}>
                <span className="emoji">{byId.get(r.categoryId)?.emoji}</span>
                <span className="grow"><span className="truncate" style={{ display: 'block', fontWeight: 550 }}>{r.merchant}</span><span className="small muted">{flowText(nextAmount(r))} {cadences[r.cadence].name.toLowerCase()}, seen {count(r.occurrences, 'time')}</span></span>
                <Button size="sm" onClick={() => update.mutate([{ id: r.id, status: 'confirmed' }])}>Confirm</Button>
                <Button size="sm" look="quiet" onClick={() => update.mutate([{ id: r.id, status: 'dismissed' }])}>Dismiss</Button>
              </div>
            ))}
          </div>
          {fresh.length > 4 && <button type="button" className="link" style={{ marginTop: 8 }} onClick={() => setAllNew(!allNew)}>{allNew ? 'Show fewer' : `Show all ${fresh.length}`}</button>}
        </Panel>
      )}
      {view === 'calendar' ? <Calendar items={items} month={month} onMonth={setMonth} /> : <List items={items} />}
      {dismissed.length > 0 && (
        <details className="quiet"><summary>{count(dismissed.length, 'dismissed series', 'dismissed series')}</summary>
          <Panel>{dismissed.map((r) => <div className="row" key={r.id} style={{ padding: '6px 0' }}><span className="grow truncate">{r.merchant} <span className="muted">{flowText(r.amount)}</span></span><Button size="sm" onClick={() => update.mutate([{ id: r.id, status: 'confirmed' }])}>Bring back</Button></div>)}</Panel>
        </details>
      )}
    </Page>
  )
}
