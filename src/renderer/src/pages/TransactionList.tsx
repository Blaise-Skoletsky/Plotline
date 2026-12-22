import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { EyeOff, Repeat2, Split, StickyNote } from 'lucide-react'
import type { Category, Transaction } from '@shared/types'
import { fullDate, longDate, today } from '../format'
import { flowText } from './TransactionHelpers'

const rowHeight = 46, dayHeight = 40, spare = 500

type Item = { type: 'day'; key: string; top: number; date: string; total: number } | { type: 'row'; key: string; top: number; index: number; t: Transaction }

/** Rows with a heading per day, each at a known height, so only what is on screen is drawn. */
function layout(rows: Transaction[], byId: Map<string, Category>): { items: Item[]; height: number } {
  const items: Item[] = []
  let top = 0, day: Extract<Item, { type: 'day' }> | null = null
  rows.forEach((t, index) => {
    if (day?.date !== t.date) {
      day = { type: 'day', key: `day-${t.date}`, top, date: t.date, total: 0 }
      items.push(day)
      top += dayHeight
    }
    if (day && !t.excluded && byId.get(t.categoryId)?.kind !== 'transfer') day.total += t.amount
    items.push({ type: 'row', key: t.id, top, index, t })
    top += rowHeight
  })
  return { items, height: top }
}

const dayName = (date: string) => date.slice(0, 4) === today().slice(0, 4) ? longDate(date) : `${longDate(date)}, ${date.slice(0, 4)}`

export interface RowActions {
  open: (index: number) => void
  toggle: (index: number, range: boolean) => void
  category: (index: number, anchor: HTMLElement) => void
}

const Row = memo(function Row({ t, index, top, category, active, selected, actions }: { t: Transaction; index: number; top: number; category: Category | undefined; active: boolean; selected: boolean; actions: RowActions }) {
  return (
    <div className={`tx-row ${t.excluded ? 'out' : ''}`} id={`tx-${t.id}`} role="row" aria-rowindex={index + 1} aria-selected={selected} data-active={active} style={{ top }} onClick={() => actions.open(index)}>
      <input type="checkbox" role="gridcell" tabIndex={-1} aria-label={`Select ${t.merchant}`} checked={selected} onChange={() => {}} onClick={(e) => { e.stopPropagation(); actions.toggle(index, e.shiftKey) }} />
      <span className={`tx-dot ${t.reviewed ? '' : 'on'}`} role="gridcell" aria-label={t.reviewed ? 'Reviewed' : 'Needs review'} title={t.reviewed ? undefined : 'Needs review'} />
      <span className="tx-name" role="gridcell">
        <span className="name truncate">{t.merchant}</span>
        {t.pending && <span className="tag">Pending</span>}
        {t.recurringId && <Repeat2 size={14} aria-label="Recurring" />}
        {t.splitParentId && <Split size={13} aria-label="Part of a split" />}
        {t.notes && <StickyNote size={13} aria-label={`Note: ${t.notes}`} />}
        {t.excluded && <EyeOff size={13} aria-label="Left out of budgets and reports" />}
        {t.tags.slice(0, 2).map((tag) => <span className="tag" key={tag}>{tag}</span>)}
      </span>
      <button type="button" role="gridcell" className="tx-cat" tabIndex={-1} aria-label={`Category: ${category?.name ?? 'none'}. Change it`} onClick={(e) => { e.stopPropagation(); actions.category(index, e.currentTarget) }}>
        <span className="emoji">{category?.emoji}</span><span className="truncate">{category?.name}</span>
      </button>
      <span className="tx-account truncate faint" role="gridcell">{t.accountName}</span>
      <span className={`tx-amount ${t.amount > 0 && !t.excluded ? 'gain' : ''}`} role="gridcell">{flowText(t.amount)}</span>
    </div>
  )
})

export function TransactionList({ rows, byId, active, selected, actions, usingKeys }: { rows: Transaction[]; byId: Map<string, Category>; active: number; selected: ReadonlySet<string>; actions: RowActions; usingKeys: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const { items, height } = useMemo(() => layout(rows, byId), [rows, byId])
  const [view, setView] = useState({ from: 0, to: 1200 })

  const measure = useCallback(() => {
    const node = ref.current, scroller = node?.closest('.page')
    if (!node || !scroller) return
    const step = 250
    const from = Math.floor((scroller.getBoundingClientRect().top - node.getBoundingClientRect().top) / step) * step
    const to = from + Math.ceil(scroller.clientHeight / step + 1) * step
    setView((v) => v.from === from && v.to === to ? v : { from, to })
  }, [])
  useLayoutEffect(measure, [measure, height])
  useEffect(() => {
    const scroller = ref.current?.closest('.page')
    if (!scroller) return
    scroller.addEventListener('scroll', measure, { passive: true })
    const size = new ResizeObserver(measure)
    size.observe(scroller)
    return () => { scroller.removeEventListener('scroll', measure); size.disconnect() }
  }, [measure])

  useEffect(() => {
    if (!usingKeys) return
    const node = ref.current, scroller = node?.closest('.page')
    const item = items.find((i) => i.type === 'row' && i.index === active)
    if (!node || !scroller || !item) return
    const y = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + item.top
    const roomAbove = 150, roomBelow = 90
    if (y < roomAbove) scroller.scrollTop += y - roomAbove
    else if (y + rowHeight > scroller.clientHeight - roomBelow) scroller.scrollTop += y + rowHeight - scroller.clientHeight + roomBelow
  }, [active, usingKeys])

  const shown = items.filter((i) => i.top > view.from - spare && i.top < view.to + spare)
  const activeId = rows[active]?.id
  return (
    <div ref={ref} className={`tx ${usingKeys ? 'keys' : ''} ${selected.size ? 'picking' : ''}`} style={{ height }} role="grid" aria-label="Transactions" aria-rowcount={rows.length} aria-multiselectable tabIndex={0} aria-activedescendant={activeId ? `tx-${activeId}` : undefined}>
      {shown.map((i) => i.type === 'day'
        ? <div className="tx-day" key={i.key} style={{ top: i.top }} title={fullDate(i.date)}><span>{dayName(i.date)}</span>{i.total !== 0 && <span className="num">{flowText(i.total)}</span>}</div>
        : <Row key={i.key} t={i.t} index={i.index} top={i.top} category={byId.get(i.t.categoryId)} active={usingKeys && i.index === active} selected={selected.has(i.t.id)} actions={actions} />)}
    </div>
  )
}
