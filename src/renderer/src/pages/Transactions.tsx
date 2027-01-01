import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { ArrowLeft, Download, Plus, Search, X } from 'lucide-react'
import type { Category, Transaction, TransactionPage, TransactionPatch } from '@shared/types'
import { Button, Empty, ErrorNote, Field, Page, Panel } from '@ui'
import { api, queryClient, useApi, useChange } from '../data'
import { addDays, addMonths, monthEnd, monthStart, moneyExact, shortDate, fullDate, today } from '../format'
import { useNav } from '../nav'
import { CategoryPicker, Popover, useCategories } from './CategoryPicker'
import { AddTransaction, AlwaysOffer, TransactionDrawer } from './TransactionDrawer'
import { CommonFilters, countedName, DatesFilter, fromParams, noFilters, toQuery, type Filters } from './TransactionFilters'
import { TransactionList, type RowActions } from './TransactionList'
import { count, useDebounced } from './TransactionHelpers'
import './Transactions.css'

const datePresets = (): { name: string; from: string; to: string }[] => {
  const now = today(), month = monthStart(now), last = addMonths(month, -1)
  return [
    { name: 'Any date', from: '', to: '' },
    { name: 'This month', from: month, to: monthEnd(now) },
    { name: 'Last month', from: last, to: monthEnd(last) },
    { name: 'Last 90 days', from: addDays(now, -89), to: now },
    { name: 'This year', from: `${now.slice(0, 4)}-01-01`, to: `${now.slice(0, 4)}-12-31` }
  ]
}

function datesText({ from, to }: Filters) {
  if (!from && !to) return 'Dates'
  const preset = datePresets().find((p) => p.from === from && p.to === to)
  if (preset) return preset.name
  if (!to) return `Since ${fullDate(from)}`
  if (!from) return `Up to ${fullDate(to)}`
  if (from === to) return fullDate(from)
  return from.slice(0, 4) === to.slice(0, 4) ? `${shortDate(from)} to ${fullDate(to)}` : `${fullDate(from)} to ${fullDate(to)}`
}
/** Tags replace the whole list, so adding one to many transactions saves once per distinct list. */
async function addTag(rows: Transaction[], tag: string) {
  const byTags = new Map<string, Transaction[]>()
  for (const t of rows) if (!t.tags.includes(tag)) byTags.set(JSON.stringify(t.tags), [...byTags.get(JSON.stringify(t.tags)) ?? [], t])
  for (const group of byTags.values()) await api.updateTransactions({ ids: group.map((t) => t.id), patch: { tags: [...group[0]?.tags ?? [], tag] } })
}

function BulkBar({ rows, onClear, onCategory, change, busy }: { rows: Transaction[]; onClear: () => void; onCategory: (anchor: HTMLElement) => void; change: (patch: TransactionPatch) => void; busy: boolean }) {
  const [asking, setAsking] = useState<{ what: 'tag' | 'name'; anchor: HTMLElement } | null>(null)
  const [text, setText] = useState('')
  const tag = useMutation({ mutationFn: (name: string) => addTag(rows, name), onSuccess: () => queryClient.invalidateQueries() })
  const total = rows.reduce((sum, t) => sum + t.amount, 0)
  const allReviewed = rows.every((t) => t.reviewed), allOut = rows.every((t) => t.excluded)
  const ask = (what: 'tag' | 'name') => (e: { currentTarget: HTMLElement }) => { setText(''); setAsking({ what, anchor: e.currentTarget }) }
  const submit = () => {
    const value = text.trim()
    if (!value || !asking) return
    if (asking.what === 'tag') tag.mutate(value); else change({ merchant: value })
    setAsking(null)
  }
  return (
    <div role="region" aria-label="Selected transactions">
      <span style={{ marginRight: 6 }}><b>{count(rows.length, 'transaction')}</b> <span className="muted num">{moneyExact(total)}</span></span>
      <Button size="sm" disabled={busy} onClick={(e) => onCategory(e.currentTarget)}>Change category</Button>
      <Button size="sm" disabled={busy} onClick={ask('name')}>Rename</Button>
      <Button size="sm" disabled={busy || tag.isPending} onClick={ask('tag')}>Add a tag</Button>
      <Button size="sm" disabled={busy} onClick={() => change({ reviewed: !allReviewed })}>{allReviewed ? 'Mark not reviewed' : 'Mark reviewed'}</Button>
      <Button size="sm" disabled={busy} onClick={() => change({ excluded: !allOut })}>{allOut ? 'Count in reports' : 'Leave out of reports'}</Button>
      <Button size="sm" icon look="quiet" aria-label="Clear the selection" onClick={onClear}><X size={16} /></Button>
      {asking && (
        <Popover anchor={asking.anchor} label={asking.what === 'tag' ? 'Add a tag' : 'Rename'} width={260} onClose={() => setAsking(null)}>
          <form className="pop-body" onSubmit={(e) => { e.preventDefault(); submit() }}>
            <Field label={asking.what === 'tag' ? 'Tag to add' : 'New name'}><input className="input" value={text} onChange={(e) => setText(e.target.value)} /></Field>
            <Button type="submit" look="primary" size="sm" disabled={!text.trim()}>{asking.what === 'tag' ? 'Add tag' : 'Rename'}</Button>
          </form>
        </Popover>
      )}
      <ErrorNote error={tag.error} />
    </div>
  )
}

/** Opened from a report, the net comes first, because that is the number the report shows. */
function sums({ sumIn, sumOut }: TransactionPage, counted: Filters['counted']): [cents: number, name: string][] {
  const out = Math.abs(sumOut)
  if (counted === 'expense') return [[out - sumIn, 'spent'], ...(sumIn ? [[out, 'charged'], [sumIn, 'refunded']] as [number, string][] : [])]
  if (counted === 'income') return [[sumIn - out, 'earned'], ...(out ? [[sumIn, 'in'], [out, 'taken back']] as [number, string][] : [])]
  return [[sumIn, 'in'], [out, 'out']]
}

export function Transactions() {
  const { route } = useNav()
  const [filters, setFilters] = useState(() => fromParams(route.params))
  const set = (patch: Partial<Filters>) => { setFilters((f) => ({ ...f, ...patch })); setSelected(new Set()); setActive(0) }
  const settledSearch = useDebounced(filters.search, 120)
  const query = toQuery({ ...filters, search: settledSearch })
  const page = useApi('listTransactions', query)
  const waiting = useApi('listTransactions', { unreviewedOnly: true, limit: 1 })
  const recurring = useApi('listRecurring')
  const { byId, error: categoryError } = useCategories()
  const update = useChange('updateTransactions')
  const save = useChange('exportTransactions')

  const [active, setActive] = useState(0)
  const [usingKeys, setUsingKeys] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [open, setOpen] = useState<Transaction | null>(null)
  const [adding, setAdding] = useState(false)
  const [picker, setPicker] = useState<{ anchor: HTMLElement; targets: Transaction[] } | null>(null)
  const [moved, setMoved] = useState<{ merchant: string; category: Category } | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const lastToggled = useRef(0)

  const rows = page.data?.rows ?? []
  const chosen = useMemo(() => rows.filter((t) => selected.has(t.id)), [rows, selected])
  const filtered = Object.keys(toQuery(filters)).length > 0
  const change = (targets: Transaction[], patch: TransactionPatch) => { if (targets.length) update.mutate([{ ids: targets.map((t) => t.id), patch }]) }

  const toggle = (index: number, range: boolean) => {
    const from = range ? Math.min(lastToggled.current, index) : index, to = range ? Math.max(lastToggled.current, index) : index
    lastToggled.current = index
    setActive(index)
    setMoved(null)
    setSelected((old) => {
      const next = new Set(old), on = !old.has(rows[index]?.id ?? '')
      for (const t of rows.slice(from, to + 1)) if (on) next.add(t.id); else next.delete(t.id)
      return next
    })
  }

  const latest = useRef({ rows, toggle })
  latest.current = { rows, toggle }
  const actions = useMemo<RowActions>(() => ({
    open: (index) => { setActive(index); setUsingKeys(false); setOpen(latest.current.rows[index] ?? null) },
    toggle: (index, range) => latest.current.toggle(index, range),
    category: (index, anchor) => { const t = latest.current.rows[index]; setActive(index); if (t) setPicker({ anchor, targets: [t] }) }
  }), [])

  const onKey = useRef((_e: KeyboardEvent) => {})
  onKey.current = (e) => {
    const target = e.target instanceof HTMLElement ? e.target : null
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || open || adding || picker) return
    if (target?.matches('input:not([type=checkbox]), textarea, select')) { if (e.key === 'Escape') target.blur(); return }
    const step = e.key === 'ArrowDown' || e.key === 'j' ? 1 : e.key === 'ArrowUp' || e.key === 'k' ? -1 : 0
    const current = rows[active]
    if (step) { setUsingKeys(true); setActive(usingKeys ? Math.max(0, Math.min(rows.length - 1, active + step)) : active) }
    else if (e.key === 'Enter' && current && usingKeys && !target?.matches('button, a')) setOpen(current)
    else if (e.key === 'r' && (chosen.length || (current && usingKeys))) {
      const targets = chosen.length ? chosen : current ? [current] : []
      change(targets, { reviewed: !targets.every((t) => t.reviewed) })
    }
    else if (e.key === 'x' && usingKeys) toggle(active, false)
    else if (e.key === 'c' && current && usingKeys) document.querySelector<HTMLElement>(`#tx-${CSS.escape(current.id)} .tx-cat`)?.click()
    else if (e.key === '/') searchRef.current?.select()
    else if (e.key === 'Escape' && selected.size) setSelected(new Set())
    else return
    e.preventDefault()
  }
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey.current(e)
    addEventListener('keydown', listen)
    return () => removeEventListener('keydown', listen)
  }, [])
  useEffect(() => { if (active > 0 && active >= rows.length) setActive(Math.max(0, rows.length - 1)) }, [active, rows.length])

  const pickCategory = useCallback((targets: Transaction[], category: Category) => {
    change(targets, { categoryId: category.id })
    const names = new Set(targets.map((t) => t.merchant)), [merchant] = names
    setSelected(new Set())
    setMoved(names.size === 1 && merchant ? { merchant, category } : null)
  }, [])

  const series = recurring.data?.find((r) => r.id === filters.recurringId)
  const error = page.error ?? categoryError ?? update.error ?? save.error

  return (
    <Page title="Transactions" actions={<>
      {route.params['back'] === 'reports' && <Button look="quiet" onClick={() => history.back()}><ArrowLeft size={16} />Back to the report</Button>}
      <Button disabled={!rows.length || save.isPending} onClick={() => save.mutate([toQuery(filters)])}><Download size={16} />Export CSV</Button>
      <Button look="primary" onClick={() => setAdding(true)}><Plus size={16} />Add by hand</Button>
    </>}>
      <div className="tx-tools">
        <div className="row wrap" style={{ gap: 8 }}>
          <div className="tx-search"><Search size={16} /><input ref={searchRef} type="search" className="input" placeholder="Search names, notes and tags" aria-label="Search transactions" value={filters.search} onChange={(e) => set({ search: e.target.value })} /></div>
          <DatesFilter text={datesText(filters)} on={Boolean(filters.from || filters.to)} onClear={() => set({ from: '', to: '' })} from={filters.from} to={filters.to} onChange={set}
            presets={datePresets().map((p) => ({ name: p.name, active: p.from === filters.from && p.to === filters.to, pick: () => set({ from: p.from, to: p.to }) }))} />
          <CommonFilters filters={filters} set={set} />
          <button type="button" className="btn tx-filter" aria-pressed={filters.needsReview} onClick={() => set({ needsReview: !filters.needsReview })}><i className="tx-dot on" />Needs review{waiting.data && waiting.data.total > 0 && <span className="num">{waiting.data.total.toLocaleString('en-US')}</span>}</button>
          {filters.counted && <button type="button" className="btn tx-filter" aria-pressed onClick={() => set({ counted: '' })}>{countedName(filters.counted)}<X size={14} aria-hidden /></button>}
          {filters.recurringId && <button type="button" className="btn tx-filter" aria-pressed onClick={() => set({ recurringId: '' })}>{series ? `Recurring: ${series.merchant}` : 'One recurring series'}<X size={14} aria-hidden /></button>}
        </div>
        <div className="tx-totals muted" aria-live="polite">
          {page.data && <><span><b className="num">{page.data.total.toLocaleString('en-US')}</b> {page.data.total === 1 ? 'transaction' : 'transactions'}</span>{sums(page.data, filters.counted).map(([cents, name]) => <span key={name}><b className="num">{moneyExact(cents)}</b> {name}</span>)}</>}
          {filtered && <button type="button" className="link" onClick={() => set(noFilters)}>Clear filters</button>}
        </div>
      </div>
      <ErrorNote error={error} />
      {save.data?.type === 'saved' && <div className="notice" role="status">Saved to {save.data.path}</div>}

      {page.data && (rows.length
        ? <>
            <Panel flush><TransactionList rows={rows} byId={byId} active={active} selected={selected} actions={actions} usingKeys={usingKeys} /></Panel>
            <p className="small faint">Press / to search, j and k to move, Enter to open, r to mark reviewed, c to change the category, x to select.</p>
          </>
        : <Panel>{filtered
            ? <Empty title={filters.needsReview ? 'Nothing left to review' : 'No transactions match'} action={<Button onClick={() => set(noFilters)}>Clear filters</Button>}>{filters.needsReview ? 'You have reviewed everything that fits these filters.' : 'Try a shorter search or a wider date range.'}</Empty>
            : <Empty title="No transactions yet" action={<Button look="primary" onClick={() => setAdding(true)}>Add by hand</Button>}>Connect a bank on the Accounts page to bring them in, or add one by hand.</Empty>}</Panel>)}

      <div className="dock">
        {chosen.length > 0
          ? <BulkBar rows={chosen} busy={update.isPending} onClear={() => setSelected(new Set())} onCategory={(anchor) => setPicker({ anchor, targets: chosen })} change={(patch) => change(chosen, patch)} />
          : moved && <div><span>{moved.merchant} moved to {moved.category.emoji} {moved.category.name}.</span><AlwaysOffer key={moved.merchant + moved.category.id} merchant={moved.merchant} action={{ type: 'category', categoryId: moved.category.id }} /><Button size="sm" icon look="quiet" aria-label="Dismiss" onClick={() => setMoved(null)}><X size={16} /></Button></div>}
      </div>

      {picker && <CategoryPicker anchor={picker.anchor} value={picker.targets.length === 1 ? picker.targets[0]?.categoryId ?? null : null} onPick={(c) => pickCategory(picker.targets, c)} onClose={() => setPicker(null)} />}
      {open && <TransactionDrawer key={open.id} transaction={open} onClose={() => setOpen(null)} />}
      {adding && <AddTransaction date={today()} onClose={() => setAdding(false)} />}
    </Page>
  )
}
