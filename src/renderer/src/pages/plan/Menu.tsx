import { createContext, use, useId, useRef, type ReactNode } from 'react'

const Close = createContext<() => void>(() => {})

/** A button that opens a list of choices. The browser closes it on Escape or a click elsewhere. */
export function Menu({ label, name, look = 'plain', wide, children }: { label: ReactNode; name: string; look?: 'plain' | 'title' | 'onDark'; wide?: boolean; children: ReactNode }) {
  const id = useId(), list = useRef<HTMLDivElement>(null)
  return (
    <>
      <button type="button" className={look === 'title' ? 'menu-title' : `btn ${look === 'onDark' ? 'on-dark' : ''}`} popoverTarget={id} aria-label={name}>{label}</button>
      <div id={id} ref={list} popover="auto" className={`menu ${wide ? 'wide' : ''}`} role="group" aria-label={name}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
          if (!by) return
          e.preventDefault()
          const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')]
          items[(items.indexOf(document.activeElement as HTMLButtonElement) + by + items.length) % items.length]?.focus()
        }}>
        <Close value={() => list.current?.hidePopover()}>{children}</Close>
      </div>
    </>
  )
}

export function MenuItem({ onPick, disabled, current, children }: { onPick: () => void; disabled?: boolean; current?: boolean; children: ReactNode }) {
  const close = use(Close)
  return <button type="button" className="menu-item" disabled={disabled} aria-current={current || undefined} onClick={() => { close(); onPick() }}>{children}</button>
}
