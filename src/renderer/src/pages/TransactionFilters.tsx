import { useState, type ReactNode } from 'react'
import { ChevronDown, X } from 'lucide-react'
import type { Category, Counted, TransactionFilter } from '@shared/types'
import { Field, NumberInput } from '@ui'
import { useApi } from '../data'
import { money } from '../format'
import { Popover, useCategories } from './CategoryPicker'

/** The filters Transactions and Reports share. */
export interface Filters { search: string; from: string; to: string; accountIds: string[]; categoryIds: string[]; merchants: string[]; tags: string[]; min: number | null; max: number | null; needsReview: boolean; recurringId: string; counted: Counted | '' }
export const noFilters: Filters = { search: '', from: '', to: '', accountIds: [], categoryIds: [], merchants: [], tags: [], min: null, max: null, needsReview: false, recurringId: '', counted: '' }

const kinds: Record<Counted, string> = { expense: 'Counted as spending', income: 'Counted as income', transfer: 'Transfers', excluded: 'Left out of reports' }
export const countedName = (counted: Counted) => kinds[counted]
const isCounted = (value: string | undefined): value is Counted => value !== undefined && Object.hasOwn(kinds, value)

/** Names can hold any character, so they travel as JSON. */
const names = (text: string | undefined): string[] => {
  if (!text) return []
  try { const list: unknown = JSON.parse(text); return Array.isArray(list) ? list.filter((n) => typeof n === 'string') : [] } catch { return [] }
}
const ids = (text: string | undefined) => text ? text.split(',') : []
const cents = (text: string | undefined) => Number(text) || null

export const fromParams = (p: Record<string, string>): Filters => ({
  search: p['search'] ?? '', from: p['from'] ?? '', to: p['to'] ?? '', recurringId: p['recurringId'] ?? '', accountIds: ids(p['accountId']), categoryIds: ids(p['categoryId']),
  merchants: names(p['merchant']), tags: names(p['tag']), min: cents(p['min']), max: cents(p['max']), needsReview: p['needsReview'] === '1', counted: isCounted(p['counted']) ? p['counted'] : ''
})

export const toParams = (f: Filters): Record<string, string> => ({
  ...(f.search ? { search: f.search } : {}), ...(f.from ? { from: f.from } : {}), ...(f.to ? { to: f.to } : {}), ...(f.recurringId ? { recurringId: f.recurringId } : {}),
  ...(f.accountIds.length ? { accountId: f.accountIds.join(',') } : {}), ...(f.categoryIds.length ? { categoryId: f.categoryIds.join(',') } : {}),
  ...(f.merchants.length ? { merchant: JSON.stringify(f.merchants) } : {}), ...(f.tags.length ? { tag: JSON.stringify(f.tags) } : {}),
  ...(f.min ? { min: String(f.min) } : {}), ...(f.max ? { max: String(f.max) } : {}), ...(f.needsReview ? { needsReview: '1' } : {}), ...(f.counted ? { counted: f.counted } : {})
})

export const toQuery = (f: Filters): TransactionFilter => ({
  ...(f.search.trim() ? { search: f.search.trim() } : {}), ...(f.from ? { from: f.from } : {}), ...(f.to ? { to: f.to } : {}),
  ...(f.accountIds.length ? { accountIds: f.accountIds } : {}), ...(f.categoryIds.length ? { categoryIds: f.categoryIds } : {}),
  ...(f.merchants.length ? { merchants: f.merchants } : {}), ...(f.tags.length ? { tags: f.tags } : {}),
  ...(f.min ? { minAbs: f.min } : {}), ...(f.max ? { maxAbs: f.max } : {}),
  ...(f.needsReview ? { unreviewedOnly: true } : {}), ...(f.recurringId ? { recurringId: f.recurringId } : {}), ...(f.counted ? { counted: f.counted } : {})
})

const amountText = ({ min, max }: Filters) => min && max ? `${money(min)} to ${money(max)}` : min ? `Over ${money(min)}` : max ? `Under ${money(max)}` : 'Amount'
const chosenText = (chosen: string[], one: string, many: string, nameOf: (id: string) => string = (id) => id) => chosen.length > 1 ? `${chosen.length} ${many}` : chosen[0] !== undefined ? nameOf(chosen[0]) : one

export function FilterButton({ text, on, onClear, width, children }: { text: string; on: boolean; onClear: () => void; width?: number; children: (close: () => void) => ReactNode }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const close = () => setAnchor(null)
  return (
    <>
      <button type="button" className="btn tx-filter" aria-pressed={on} aria-haspopup="dialog" onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        <span className="truncate">{text}</span>
        {on ? <X size={14} aria-hidden onClick={(e) => { e.stopPropagation(); close(); onClear() }} /> : <ChevronDown size={14} />}
      </button>
      {anchor && <Popover anchor={anchor} label={text} onClose={close} {...(width ? { width } : {})}>{children(close)}</Popover>}
    </>
  )
}

const longest = 200
interface Option { id: string; name: string; group: string; emoji?: string }
function CheckList({ options, chosen, onChange, placeholder, none }: { options: Option[]; chosen: string[]; onChange: (ids: string[]) => void; placeholder: string; none: string }) {
  const [search, setSearch] = useState('')
  const [first] = useState(() => new Set(chosen))
  const wanted = search.trim().toLowerCase()
  const found = options.filter((o) => `${o.name} ${o.group}`.toLowerCase().includes(wanted))
  // A long list shows its start, so what was already chosen has to come first to be found again.
  const shown = (found.length > longest ? [...found.filter((o) => first.has(o.id)), ...found.filter((o) => !first.has(o.id))] : found).slice(0, longest)
  return (
    <>
      <input className="input pop-search" placeholder={placeholder} aria-label={placeholder} value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="pop-list">
        {shown.map((o, i) => (
          <div key={o.id}>
            {o.group && o.group !== shown[i - 1]?.group && <div className="pop-group">{o.group}</div>}
            <label className="pop-option"><input type="checkbox" checked={chosen.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...chosen, o.id] : chosen.filter((id) => id !== o.id))} />{o.emoji && <span className="emoji">{o.emoji}</span>}<span className="truncate">{o.name}</span></label>
          </div>
        ))}
        {found.length > longest && <div className="pop-none small">Type to see the other {(found.length - longest).toLocaleString('en-US')}.</div>}
        {!shown.length && <div className="pop-none">{search ? `Nothing matches "${search}".` : none}</div>}
      </div>
    </>
  )
}

export function DatesFilter({ text, on, onClear, presets, from, to, onChange }: { text: string; on: boolean; onClear: () => void; presets: { name: string; active: boolean; pick: () => void }[]; from: string; to: string; onChange: (dates: { from?: string; to?: string }) => void }) {
  return (
    <FilterButton text={text} on={on} onClear={onClear} width={330}>{(close) => (
      <div>
        <div className="pop-list">{presets.map((p) => <button type="button" className="pop-option" key={p.name} data-active={p.active} onClick={() => { p.pick(); close() }}>{p.name}</button>)}</div>
        <div className="pop-body form-2" style={{ borderTop: '1px solid var(--line)' }}>
          <Field label="From"><input type="date" className="input" value={from} onChange={(e) => onChange({ from: e.target.value })} /></Field>
          <Field label="To"><input type="date" className="input" value={to} onChange={(e) => onChange({ to: e.target.value })} /></Field>
        </div>
      </div>
    )}</FilterButton>
  )
}

/** What each filter that is on says, for the buttons and for an exported picture. */
export function useFilterNames(filters: Filters) {
  const { byId } = useCategories()
  const accounts = useApi('listAccounts').data
  const category = chosenText(filters.categoryIds, 'Category', 'categories', (id) => byId.get(id)?.name ?? 'Category')
  const account = chosenText(filters.accountIds, 'Account', 'accounts', (id) => accounts?.find((a) => a.id === id)?.name ?? 'Account')
  const merchant = chosenText(filters.merchants, 'Merchant', 'merchants'), tag = chosenText(filters.tags, 'Tag', 'tags', (t) => `Tag: ${t}`), amount = amountText(filters)
  const active = [
    ...(filters.categoryIds.length ? [category] : []), ...(filters.merchants.length ? [merchant] : []), ...(filters.accountIds.length ? [account] : []),
    ...(filters.tags.length ? [tag] : []), ...(filters.min || filters.max ? [amount] : [])
  ]
  return { category, account, merchant, tag, amount, active }
}

/** Category, merchant, account, tag and amount. */
export function CommonFilters({ filters, set, categories = () => true }: { filters: Filters; set: (patch: Partial<Filters>) => void; categories?: (category: Category) => boolean }) {
  const { list } = useCategories()
  const accounts = useApi('listAccounts').data ?? []
  const choices = useApi('listFilterChoices').data ?? { merchants: [], tags: [] }
  const text = useFilterNames(filters)
  const plain = (values: string[]) => values.map((name) => ({ id: name, name, group: '' }))
  return (
    <>
      <FilterButton text={text.category} on={filters.categoryIds.length > 0} onClear={() => set({ categoryIds: [] })}>{() =>
        <CheckList options={list.filter(categories)} chosen={filters.categoryIds} onChange={(categoryIds) => set({ categoryIds })} placeholder="Find a category" none="No categories yet." />}</FilterButton>
      <FilterButton text={text.merchant} on={filters.merchants.length > 0} onClear={() => set({ merchants: [] })}>{() =>
        <CheckList options={plain(choices.merchants)} chosen={filters.merchants} onChange={(merchants) => set({ merchants })} placeholder="Find a merchant" none="No merchants yet." />}</FilterButton>
      <FilterButton text={text.account} on={filters.accountIds.length > 0} onClear={() => set({ accountIds: [] })}>{() =>
        <CheckList options={accounts.map((a) => ({ id: a.id, name: a.name, group: a.institution ?? 'Added by hand' })).sort((a, b) => a.group.localeCompare(b.group))} chosen={filters.accountIds} onChange={(accountIds) => set({ accountIds })} placeholder="Find an account" none="No accounts yet." />}</FilterButton>
      <FilterButton text={text.tag} on={filters.tags.length > 0} onClear={() => set({ tags: [] })}>{() =>
        <CheckList options={plain(choices.tags)} chosen={filters.tags} onChange={(tags) => set({ tags })} placeholder="Find a tag" none="No tags yet. Open a transaction to add one." />}</FilterButton>
      <FilterButton text={text.amount} on={Boolean(filters.min || filters.max)} onClear={() => set({ min: null, max: null })} width={290}>{() =>
        <div className="pop-body form-2">
          <Field label="At least"><NumberInput unit="cents" min={0} value={filters.min} onChange={(min) => set({ min })} /></Field>
          <Field label="At most"><NumberInput unit="cents" min={0} value={filters.max} onChange={(max) => set({ max })} /></Field>
        </div>}</FilterButton>
    </>
  )
}
