import './CashFlow.parts.css'
import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import type { CashFlow, Cents, ReportInput } from '@shared/types'
import { money } from '../format'
import type { Span } from './CashFlow.periods'

export type By = ReportInput['by']
export const byOptions = [{ value: 'category', label: 'Category' }, { value: 'group', label: 'Group' }, { value: 'merchant', label: 'Merchant' }] as const

export interface FlowRow { id: string; name: string; emoji: string | null; total: Cents; count: number; link: Record<string, string> }

/** Largest first. Merchants are only known for spending. */
export function flowRows(flow: CashFlow, kind: 'expense' | 'income', by: By): FlowRow[] {
  if (by === 'merchant') return flow.byMerchant.map((m) => ({ id: m.merchant, name: m.merchant, emoji: null, total: m.total, count: m.count, link: { merchant: JSON.stringify([m.merchant]), counted: kind } }))
  const rows = new Map<string, FlowRow>()
  for (const { category, total, count } of flow.byCategory) {
    if (category.kind !== kind) continue
    const id = by === 'group' ? category.group : category.id
    const row = rows.get(id)
    if (!row) rows.set(id, { id, name: by === 'group' ? category.group : category.name, emoji: by === 'group' ? null : category.emoji, total, count, link: { categoryId: category.id, counted: kind } })
    else { row.total += total; row.count += count; row.link = { ...row.link, categoryId: `${row.link['categoryId']},${category.id}` } }
  }
  return [...rows.values()].sort((a, b) => b.total - a.total)
}

export const flowTotals = (flow: CashFlow) => flow.months.reduce((t, m) => ({ income: t.income + m.income, expenses: t.expenses + m.expenses }), { income: 0, expenses: 0 })

export const spanLink = ({ from, to }: Span) => ({ from, to })

export function change(now: Cents, before: Cents): string {
  const difference = now - before
  return Math.abs(difference) < 100 ? 'No change' : `${money(Math.abs(difference))} ${difference > 0 ? 'more' : 'less'}`
}

export function Facts({ rows }: { rows: { label: ReactNode; value: ReactNode; note?: ReactNode }[] }) {
  return <dl className="an-facts">{rows.map((r, i) => <div key={i}><dt>{r.label}</dt><dd>{r.value}{r.note && <small>{r.note}</small>}</dd></div>)}</dl>
}

export function Named({ emoji, color, children }: { emoji?: string | null; color?: string; children: ReactNode }) {
  return <span className="an-name-cell">{color && <i className="swatch" style={{ background: color }} />}{emoji && <span className="emoji" aria-hidden>{emoji}</span>}<span className="truncate">{children}</span></span>
}

export function SortHead<K extends string>({ id, sort, onSort, right, children }: { id: K; sort: { by: K; down: boolean }; onSort: (sort: { by: K; down: boolean }) => void; right?: boolean; children: ReactNode }) {
  const on = sort.by === id
  const Icon = on && !sort.down ? ArrowUp : ArrowDown
  return <th className={right ? 'r' : ''} aria-sort={on ? (sort.down ? 'descending' : 'ascending') : undefined}><button type="button" className={`an-sort ${right ? 'right' : ''}`} data-on={on} onClick={() => onSort({ by: id, down: on ? !sort.down : true })}>{children}<Icon size={13} /></button></th>
}
