import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { Cents } from '@shared/types'
import { money, moneyExact } from '../format'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { look?: 'plain' | 'primary' | 'danger' | 'quiet'; size?: 'md' | 'sm'; icon?: boolean }
/** `icon` makes it square; give it an aria-label. */
export function Button({ look = 'plain', size = 'md', icon, className = '', type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={`btn ${look} ${size} ${icon ? 'icon' : ''} ${className}`} {...rest} />
}

export function Panel({ title, actions, flush, className = '', children }: { title?: ReactNode; actions?: ReactNode; flush?: boolean; className?: string; children: ReactNode }) {
  return (
    <section className={`panel ${flush ? 'flush' : ''} ${className}`}>
      {(title || actions) && <header>{title && <h2>{title}</h2>}{actions}</header>}
      {children}
    </section>
  )
}

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return <div className="inner"><div className="page-head"><h1>{title}</h1>{actions}</div>{children}</div>
}

export function Stat({ label, value, note, hero }: { label: ReactNode; value: ReactNode; note?: ReactNode; hero?: boolean }) {
  return <div className={`stat ${hero ? 'hero' : ''}`}><div className="muted">{label}</div><div className="value">{value}</div>{note && <div className="small muted">{note}</div>}</div>
}

/** Colors: `change` colors gains and losses, `flow` colors only money in, default is plain ink. */
export function Money({ cents, color, exact = true, sign }: { cents: Cents; color?: 'change' | 'flow'; exact?: boolean; sign?: boolean }) {
  const tone = cents > 0 && color ? 'gain' : cents < 0 && color === 'change' ? 'loss' : ''
  return <span className={`num ${tone}`}>{sign && cents > 0 ? '+' : ''}{exact ? moneyExact(cents) : money(cents)}</span>
}

export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return <label className="field"><span className="label">{label}</span>{children}{hint && <span className="hint">{hint}</span>}</label>
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  )
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }) {
  return <input type="checkbox" role="switch" className="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
}

/**
 * Number box that lets the owner type freely and reports valid numbers as they type.
 * `unit="percent"` shows 7 for 0.07. `unit="cents"` shows 12.50 for 1250. `unit="dollars"` is as-is.
 */
export function NumberInput({ value, onChange, unit = 'plain', min, max, label, id }: { value: number | null; onChange: (value: number) => void; unit?: 'plain' | 'dollars' | 'cents' | 'percent'; min?: number; max?: number; label?: string; id?: string }) {
  const scale = unit === 'percent' || unit === 'cents' ? 100 : 1
  const show = (v: number | null) => v === null ? '' : (unit === 'percent' ? v * scale : v / scale).toLocaleString('en-US', { maximumFractionDigits: unit === 'percent' ? 3 : 2, useGrouping: unit === 'dollars' || unit === 'cents' })
  const [text, setText] = useState(show(value))
  const [focused, setFocused] = useState(false)
  useEffect(() => { if (!focused) setText(show(value)) }, [value, focused])
  const parsed = text.trim() === '' ? NaN : Number(text.replaceAll(',', ''))
  const next = unit === 'percent' ? parsed / 100 : unit === 'cents' ? Math.round(parsed * 100) : parsed
  const valid = (n: number) => Number.isFinite(n) && (min === undefined || n >= min) && (max === undefined || n <= max)
  const isMoney = unit === 'dollars' || unit === 'cents'
  return (
    <span className={`affix ${isMoney ? 'has-pre' : ''} ${unit === 'percent' ? 'has-post' : ''}`}>
      {isMoney && <span className="pre">$</span>}
      <input id={id} aria-label={label} className="input num" inputMode="decimal" value={text} aria-invalid={text !== '' && !valid(next)}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onChange={(e) => {
          setText(e.target.value)
          const p = e.target.value.trim() === '' ? NaN : Number(e.target.value.replaceAll(',', ''))
          const n = unit === 'percent' ? p / 100 : unit === 'cents' ? Math.round(p * 100) : p
          if (valid(n)) onChange(n)
        }} />
      {unit === 'percent' && <span className="post">%</span>}
    </span>
  )
}

export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const share = max > 0 ? value / max : value > 0 ? 2 : 0
  return <div className={`meter ${share > 1 ? 'over' : share > 0.85 && share < 1 ? 'warn' : ''}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}><i style={{ width: `${Math.min(100, Math.max(0, share * 100))}%` }} /></div>
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><h2>{title}</h2>{children && <p>{children}</p>}{action}</div>
}

/** Mount it to open it, unmount it to close it. */
export function Dialog({ title, onClose, shape = 'modal', children }: { title: string; onClose: () => void; shape?: 'modal' | 'wide' | 'drawer'; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => { ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} className={shape === 'drawer' ? 'drawer' : `modal ${shape}`} aria-labelledby={heading}
      onCancel={(e) => { e.preventDefault(); onClose() }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="dialog-head"><h2 id={heading}>{title}</h2><Button icon look="quiet" aria-label="Close" onClick={onClose}><X size={18} /></Button></div>
      <div className="dialog-body">{children}</div>
    </dialog>
  )
}

export function ErrorNote({ error }: { error: Error | null }) {
  return error ? <div className="notice bad" role="alert">{error.message}</div> : null
}
