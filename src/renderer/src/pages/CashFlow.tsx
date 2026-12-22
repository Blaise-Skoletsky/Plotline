import { useState } from 'react'
import type { CashFlowMonth, IsoDate } from '@shared/types'
import { BarList, Button, ColumnChart, Empty, ErrorNote, Legend, Page, Panel, Segmented, Stat } from '@ui'
import { useApi } from '../data'
import { dollars, money, percent, today } from '../format'
import { useNav } from '../nav'
import { byOptions, change, Facts, flowRows, Named, spanLink, type By } from './CashFlow.parts'
import { lastPeriods, spanBefore, spanName, type Grain, type Period } from './CashFlow.periods'

const grains = [{ value: 'month', label: 'Month' }, { value: 'quarter', label: 'Quarter' }, { value: 'year', label: 'Year' }] as const
const shown: Record<Grain, number> = { month: 12, quarter: 8, year: 5 }
const shortList = 8

const sumOver = (months: CashFlowMonth[], { from, to }: Period) =>
  months.filter((m) => m.month >= from.slice(0, 7) && m.month <= to.slice(0, 7)).reduce((t, m) => ({ income: t.income + m.income, expenses: t.expenses + m.expenses }), { income: 0, expenses: 0 })
const rate = (t: { income: number; expenses: number }) => (t.income > 0 ? (t.income - t.expenses) / t.income : null)

export function CashFlow() {
  const { go } = useNav()
  const now = today()
  const [grain, setGrain] = useState<Grain>('month')
  const [pickedFrom, setPickedFrom] = useState<IsoDate | null>(null)
  const [by, setBy] = useState<By>('category')
  const [all, setAll] = useState(false)

  const history = useApi('getCashFlow', { from: `${Number(now.slice(0, 4)) - shown.year + 1}-01-01`, to: lastPeriods('year', now, 1)[0]?.to ?? now })
  const candidates = lastPeriods(grain, now, shown[grain]).map((p) => ({ ...p, ...sumOver(history.data?.months ?? [], p) }))
  const first = candidates.findIndex((p) => p.income || p.expenses)
  const periods = candidates.slice(Math.max(0, first))
  const index = Math.max(0, periods.findIndex((p) => p.from === pickedFrom) === -1 ? periods.length - 1 : periods.findIndex((p) => p.from === pickedFrom))
  const picked = periods[index] ?? { from: now, to: now, name: '', short: '', income: 0, expenses: 0 }
  const before = spanBefore(picked, now)
  const flow = useApi('getCashFlow', spanLink(picked))
  const past = useApi('getCashFlow', before)

  const actions = <Segmented label="Length of each period" value={grain} options={grains} onChange={(g) => { setGrain(g); setPickedFrom(null) }} />
  const error = history.error ?? flow.error ?? past.error
  if (!history.data || !flow.data || !past.data) return <Page title="Cash flow" actions={actions}><ErrorNote error={error} /></Page>
  if (first === -1) return <Page title="Cash flow"><Panel><Empty title="No income or spending yet" action={<Button look="primary" onClick={() => go('settings')}>Connect a bank</Button>}>Connect a bank and this page will show what comes in, what goes out and what you keep.</Empty></Panel></Page>

  const kept = picked.income - picked.expenses
  const earlier = past.data.months.reduce((t, m) => ({ income: t.income + m.income, expenses: t.expenses + m.expenses }), { income: 0, expenses: 0 })
  const running = picked.to >= now
  const beforeName = spanName(before)
  const share = rate(picked), shareBefore = rate(earlier)
  const spending = flowRows(flow.data, 'expense', by).filter((r) => r.total > 0)
  const earned = flowRows(flow.data, 'income', 'category')
  const old = new Map(flowRows(past.data, 'expense', by).map((r) => [r.id, r]))
  const current = new Map(flowRows(flow.data, 'expense', by).map((r) => [r.id, r]))
  const moved = [...new Set([...old.keys(), ...current.keys()])]
    .flatMap((id) => { const row = current.get(id) ?? old.get(id); return row ? [{ ...row, was: old.get(id)?.total ?? 0, is: current.get(id)?.total ?? 0 }] : [] })
    .filter((r) => Math.abs(r.is - r.was) >= 1000).sort((a, b) => Math.abs(b.is - b.was) - Math.abs(a.is - a.was)).slice(0, 6)
  const open = (id: string, rows: { id: string; link: Record<string, string> }[]) => { const row = rows.find((r) => r.id === id); if (row) go('transactions', { ...row.link, ...spanLink(picked) }) }

  return (
    <Page title="Cash flow" actions={actions}>
      <ErrorNote error={error} />
      <Panel>
        <div className="an-lead">
          <div className="an-side">
            <Stat hero label={`${kept >= 0 ? 'Kept' : 'Overspent'} in ${picked.name}${running ? ' so far' : ''}`} value={money(Math.abs(kept))} />
            <Facts rows={[
              { label: 'Income', value: money(picked.income), note: change(picked.income, earlier.income) },
              { label: 'Spending', value: money(picked.expenses), note: change(picked.expenses, earlier.expenses) },
              { label: 'Savings rate', value: share === null ? 'No income' : percent(share, 0), note: shareBefore === null ? undefined : `${percent(shareBefore, 0)} before` }
            ]} />
            <p className="small faint">Compared with {beforeName}{running ? ', the same number of days' : ''}.</p>
          </div>
          <div className="stack">
            <Legend items={[{ name: 'Income', color: 'var(--c1)' }, { name: 'Spending', color: 'var(--c2)' }]} />
            <ColumnChart ariaLabel={`Income and spending by ${grain}`} height={264} labels={periods.map((p) => p.short)} tipFormat={dollars} tipTitle={(i) => periods[i]?.name ?? ''} picked={index}
              series={[{ name: 'Income', color: 'var(--c1)', values: periods.map((p) => p.income / 100) }, { name: 'Spending', color: 'var(--c2)', values: periods.map((p) => p.expenses / 100) }]}
              onPick={(i) => setPickedFrom(periods[i]?.from ?? null)} />
          </div>
        </div>
      </Panel>
      <div className="cols">
        <Panel className="w7" title={`Spending in ${picked.name}`} actions={<Segmented label="Group spending by" value={by} options={byOptions} onChange={(v) => { setBy(v); setAll(false) }} />}>
          {spending.length ? <BarList items={(all ? spending : spending.slice(0, shortList)).map((r) => ({ id: r.id, name: <>{r.emoji && <span aria-hidden>{r.emoji} </span>}{r.name}</>, value: r.total, text: money(r.total), color: 'var(--c2)' }))} onPick={(id) => open(id, spending)} />
            : <Empty title="Nothing spent">No spending was recorded in this period.</Empty>}
          {spending.length > shortList && <button type="button" className="an-text-btn" style={{ marginTop: 8 }} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${spending.length}`}</button>}
        </Panel>
        <div className="w5 stack" style={{ gap: 20 }}>
          <Panel title="Income">
            {earned.length ? <BarList items={earned.map((r) => ({ id: r.id, name: <>{r.emoji && <span aria-hidden>{r.emoji} </span>}{r.name}</>, value: Math.max(0, r.total), text: money(r.total) }))} onPick={(id) => open(id, earned)} /> : <p className="muted">No income was recorded in this period.</p>}
          </Panel>
          <Panel title="What changed most">
            {moved.length ? <table className="table"><tbody>{moved.map((r) => (
              <tr key={r.id} className="click" onClick={() => go('transactions', { ...r.link, ...spanLink(picked) })}>
                <td><Named emoji={r.emoji}><button type="button" className="an-text-btn plain">{r.name}</button></Named></td>
                <td className="r">{change(r.is, r.was)}</td>
              </tr>))}</tbody></table> : <p className="muted">Spending was close to {beforeName} everywhere.</p>}
          </Panel>
        </div>
      </div>
    </Page>
  )
}
