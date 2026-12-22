import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import type { Category, CategoryKind } from '@shared/types'
import { useApi } from '../data'
import './CategoryPicker.css'

export function useCategories() {
  const query = useApi('listCategories')
  const byId = useMemo(() => new Map(query.data?.map((c) => [c.id, c])), [query.data])
  return { list: query.data ?? [], byId, ready: query.data !== undefined, error: query.error }
}

/** Mount it to open it. It sits in the top layer, so render it inside a dialog when its anchor is in one. */
export function Popover({ anchor, onClose, label, width = 280, children }: { anchor: HTMLElement; onClose: () => void; label: string; width?: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    node.showPopover()
    const place = () => {
      const a = anchor.getBoundingClientRect(), below = innerHeight - a.bottom - 12
      node.style.left = `${Math.max(8, Math.min(a.left, innerWidth - width - 8))}px`
      node.style.top = `${node.offsetHeight <= below || below > a.top ? a.bottom + 4 : Math.max(8, a.top - node.offsetHeight - 4)}px`
    }
    place()
    const size = new ResizeObserver(place)
    size.observe(node)
    node.querySelector<HTMLElement>('input, button, select')?.focus({ preventScroll: true })
    const outside = (e: Event) => { if (e.target instanceof Node && !node.contains(e.target) && !anchor.contains(e.target)) close.current() }
    const away = (e: Event) => { if (!(e.target instanceof Node && node.contains(e.target))) close.current() }
    addEventListener('pointerdown', outside, true)
    addEventListener('scroll', away, true)
    addEventListener('resize', away)
    return () => {
      size.disconnect()
      removeEventListener('pointerdown', outside, true)
      removeEventListener('scroll', away, true)
      removeEventListener('resize', away)
      if (node.contains(document.activeElement)) anchor.focus({ preventScroll: true })
      node.hidePopover()
    }
  }, [anchor, width])
  return (
    <div ref={ref} popover="manual" className="pop" role="dialog" aria-label={label} style={{ width }}
      onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); onClose() } }}>
      {children}
    </div>
  )
}

const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean)

export function CategoryPicker({ anchor, value, onPick, onClose, exclude, kind }: { anchor: HTMLElement; value?: string | null; onPick: (category: Category) => void; onClose: () => void; exclude?: string; kind?: CategoryKind }) {
  const { list } = useCategories()
  const [search, setSearch] = useState('')
  const [active, setActive] = useState<number | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const shown = useMemo(() => {
    const terms = words(search)
    const open = list.filter((c) => c.id !== exclude && (!kind || c.kind === kind))
    if (!terms.length) return open
    const hits = open.filter((c) => { const text = `${c.name} ${c.group}`.toLowerCase(); return terms.every((t) => text.includes(t)) })
    const rank = (c: Category) => { const name = c.name.toLowerCase(), first = terms[0] ?? ''; return name.startsWith(first) ? 0 : name.includes(first) ? 1 : 2 }
    return hits.sort((a, b) => rank(a) - rank(b))
  }, [list, search, exclude, kind])
  const current = Math.min(active ?? Math.max(0, search ? 0 : shown.findIndex((c) => c.id === value)), Math.max(0, shown.length - 1))

  useLayoutEffect(() => { listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' }) }, [current, shown])

  const pick = (category: Category | undefined) => { if (category) { onPick(category); onClose() } }
  const keys = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step && shown.length) { e.preventDefault(); setActive((current + step + shown.length) % shown.length) }
    if (e.key === 'Enter') { e.preventDefault(); pick(shown[current]) }
    if (e.key === 'Tab') { e.preventDefault(); onClose() }
  }
  return (
    <Popover anchor={anchor} onClose={onClose} label="Choose a category">
      <input className="input pop-search" placeholder="Find a category" value={search} role="combobox" aria-expanded aria-controls="category-options" aria-activedescendant={shown[current] ? `category-${shown[current].id}` : undefined}
        onChange={(e) => { setSearch(e.target.value); setActive(null) }} onKeyDown={keys} />
      <div className="pop-list" id="category-options" role="listbox" ref={listRef}>
        {shown.map((c, i) => (
          <div key={c.id}>
            {!search && c.group !== shown[i - 1]?.group && <div className="pop-group">{c.group}</div>}
            <button type="button" id={`category-${c.id}`} role="option" aria-selected={c.id === value} tabIndex={-1} className="pop-option" data-active={i === current} onClick={() => pick(c)}>
              <span className="emoji">{c.emoji}</span><span className="truncate">{c.name}</span>{c.id === value && <Check size={15} />}
            </button>
          </div>
        ))}
        {!shown.length && <div className="pop-none">No category matches "{search}".</div>}
      </div>
    </Popover>
  )
}

/** A button that shows the category and opens the picker. */
export function CategoryField({ value, onPick, label = 'Category', exclude, kind, placeholder = 'Choose a category' }: { value: string | null; onPick: (category: Category) => void; label?: string; exclude?: string; kind?: CategoryKind; placeholder?: string }) {
  const { byId } = useCategories()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const category = value ? byId.get(value) : undefined
  return (
    <>
      <button type="button" className="btn cat-field" aria-label={`${label}: ${category?.name ?? 'none'}`} aria-haspopup="listbox" onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        {category ? <><span className="emoji">{category.emoji}</span><span className="truncate">{category.name}</span></> : <span className="faint">{placeholder}</span>}
        <ChevronDown size={15} />
      </button>
      {anchor && <CategoryPicker anchor={anchor} value={value} onPick={onPick} onClose={() => setAnchor(null)} {...(exclude ? { exclude } : {})} {...(kind ? { kind } : {})} />}
    </>
  )
}
