import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { scaleLinear } from 'd3-scale'
import { area, curveMonotoneX, line } from 'd3-shape'
import { shortDollars } from '../format'

/** Fixed order. Give an entity one color and keep it; a seventh series is "Other". */
export const seriesColors = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)'] as const
export const otherColor = 'var(--c-other)'

export function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    setWidth(node.clientWidth)
    const observer = new ResizeObserver(() => setWidth(node.clientWidth))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

export function Tip({ x, width, title, rows, children }: { x: number; width: number; title: string; rows: { name: string; color?: string; value: string }[]; children?: ReactNode }) {
  const flip = x > width - 220
  return (
    <div className="tip" style={{ top: 0, left: flip ? undefined : x + 12, right: flip ? width - x + 12 : undefined }}>
      <div className="t">{title}</div>
      {rows.map((r) => <div className="l" key={r.name}>{r.color && <i className="key" style={{ background: r.color }} />}<b>{r.value}</b><span>{r.name}</span></div>)}
      {children}
    </div>
  )
}

export interface LineSeries { name: string; color: string; values: (number | null)[]; dashed?: boolean; fill?: boolean }
export interface PlotGeometry { width: number; height: number; left: number; right: number; top: number; bottom: number; x: (index: number) => number; y: (value: number) => number }

/** Lines over a shared x axis, in dollars. `overlay` draws extra SVG with the chart's own scales. */
export function LineChart({ labels, series, height = 240, band, tickEvery, format = shortDollars, tipFormat = format, tipTitle = (i) => labels[i] ?? '', tipExtra, overlay, fromZero, ariaLabel }: {
  labels: string[]; series: LineSeries[]; height?: number; band?: { low: number[]; high: number[]; color: string }
  tickEvery?: number; format?: (v: number) => string; tipFormat?: (v: number) => string
  tipTitle?: (index: number) => string; tipExtra?: (index: number) => ReactNode; overlay?: (g: PlotGeometry) => ReactNode; fromZero?: boolean; ariaLabel: string
}) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState<number | null>(null)
  const all = [...series.flatMap((s) => s.values.filter((v) => v !== null)), ...(band ? [...band.low, ...band.high] : [])]
  let low = Math.min(...all, fromZero ? 0 : Infinity), high = Math.max(...all, fromZero ? 0 : -Infinity)
  if (!all.length) { low = 0; high = 1 }
  if (low === high) { low -= Math.abs(low) * .05 + 1; high += Math.abs(high) * .05 + 1 }
  const g = { left: 54, right: Math.max(55, width - 10), top: 8, bottom: height - 24 }
  const y = scaleLinear().domain([low, high]).nice(4).range([g.bottom, g.top])
  const last = Math.max(1, labels.length - 1)
  const x = (i: number) => g.left + (i / last) * (g.right - g.left)
  const step = tickEvery ?? Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor((g.right - g.left) / 74))))
  const path = line<number | null>().defined((v) => v !== null).x((_, i) => x(i)).y((v) => y(v ?? 0)).curve(curveMonotoneX)
  const wash = area<number | null>().defined((v) => v !== null).x((_, i) => x(i)).y0(y(Math.max(y.domain()[0] ?? 0, 0))).y1((v) => y(v ?? 0)).curve(curveMonotoneX)
  const point = hover !== null && hover < labels.length ? hover : null
  const [zeroLow = 0, zeroHigh = 0] = y.domain()
  return (
    <div className="chart" ref={ref} style={{ minHeight: height }}>
      {width > 0 && (
        <svg height={height} role="img" aria-label={ariaLabel} tabIndex={0}
          onPointerMove={(e) => { const left = e.currentTarget.getBoundingClientRect().left; setHover(Math.min(labels.length - 1, Math.max(0, Math.round(((e.clientX - left - g.left) / (g.right - g.left)) * last)))) }}
          onPointerLeave={() => setHover(null)} onBlur={() => setHover(null)}
          onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); setHover((h) => Math.min(labels.length - 1, Math.max(0, (h ?? (d > 0 ? -1 : labels.length)) + d))) } }}>
          {y.ticks(4).map((t) => <g key={t}><line className={t === 0 && zeroLow < 0 && zeroHigh > 0 ? 'zero' : 'grid'} x1={g.left} x2={g.right} y1={y(t)} y2={y(t)} /><text x={g.left - 8} y={y(t) + 4} textAnchor="end">{format(t)}</text></g>)}
          {labels.map((l, i) => i % step === 0 && <text key={i} x={x(i)} y={height - 6} textAnchor="middle">{l}</text>)}
          {band && <path d={area<number>().x((_, i) => x(i)).y0((_, i) => y(band.low[i] ?? 0)).y1((v) => y(v)).curve(curveMonotoneX)(band.high) ?? ''} fill={band.color} opacity={.13} />}
          {series.map((s) => s.fill && <path key={s.name} d={wash(s.values) ?? ''} fill={s.color} opacity={.1} />)}
          {series.map((s) => <path key={s.name} d={path(s.values) ?? ''} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dashed ? '6 4' : undefined} />)}
          {overlay?.({ width, height, ...g, x, y })}
          {point !== null && <g pointerEvents="none"><line x1={x(point)} x2={x(point)} y1={g.top} y2={g.bottom} stroke="var(--ink-3)" />
            {series.map((s) => { const v = s.values[point]; return v != null && <circle key={s.name} cx={x(point)} cy={y(v)} r={4.5} fill={s.color} stroke="var(--surface)" strokeWidth={2} /> })}</g>}
        </svg>
      )}
      {point !== null && <Tip x={x(point)} width={width} title={tipTitle(point)} rows={series.flatMap((s) => { const v = s.values[point]; return v == null ? [] : [{ name: s.name, color: s.color, value: tipFormat(v) }] })}>{tipExtra?.(point)}</Tip>}
    </div>
  )
}

export interface ColumnSeries { name: string; color: string; values: number[] }

/** Room one written total needs. In narrower columns only the tallest is written, and the rest show on hover. */
const totalRoom = 46

/** Columns by period. `stacked` piles series up (negatives go below zero); otherwise they sit side by side. `totals` writes a number above each one. */
export function ColumnChart({ labels, series, height = 220, stacked, totals: written, format = shortDollars, tipFormat = format, tipTitle = (i) => labels[i] ?? '', tipExtra, onPick, picked, ariaLabel }: {
  labels: string[]; series: ColumnSeries[]; height?: number; stacked?: boolean; totals?: string[]; format?: (v: number) => string; tipFormat?: (v: number) => string
  tipTitle?: (index: number) => string; tipExtra?: (index: number) => ReactNode; onPick?: (index: number) => void; picked?: number | null; ariaLabel: string
}) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState<number | null>(null)
  const totals = labels.map((_, i) => series.reduce((t, s) => { const v = s.values[i] ?? 0; return stacked ? (v >= 0 ? [t[0] + v, t[1]] as const : [t[0], t[1] + v] as const) : [Math.max(t[0], v), Math.min(t[1], v)] as const }, [0, 0] as readonly [number, number]))
  const g = { left: 54, right: Math.max(55, width - 6), top: written ? 24 : 8, bottom: height - 24 }
  const y = scaleLinear().domain([Math.min(0, ...totals.map((t) => t[1])), Math.max(1, ...totals.map((t) => t[0]))]).nice(4).range([g.bottom, g.top])
  const slot = (g.right - g.left) / Math.max(1, labels.length)
  const per = stacked ? 1 : series.length
  const bar = Math.max(2, Math.min(stacked ? 56 : 34, (slot * .72 - (per - 1) * 2) / per))
  const tallest = totals.reduce((best, t, i) => t[0] > (totals[best]?.[0] ?? 0) ? i : best, 0)
  const step = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor((g.right - g.left) / 48))))
  const shape = (bx: number, from: number, to: number, rounded: boolean) => {
    const a = y(from), b = y(to), r = rounded ? Math.min(4, bar / 2, Math.abs(a - b)) : 0, s = b < a ? 1 : -1
    return `M${bx},${a}V${b + s * r}Q${bx},${b} ${bx + r},${b}H${bx + bar - r}Q${bx + bar},${b} ${bx + bar},${b + s * r}V${a}Z`
  }
  return (
    <div className="chart" ref={ref} style={{ minHeight: height }}>
      {width > 0 && (
        <svg height={height} role="img" aria-label={ariaLabel} onPointerLeave={() => setHover(null)}>
          {y.ticks(4).map((t) => <g key={t}><line className={t === 0 ? 'zero' : 'grid'} x1={g.left} x2={g.right} y1={y(t)} y2={y(t)} /><text x={g.left - 8} y={y(t) + 4} textAnchor="end">{format(t)}</text></g>)}
          {labels.map((l, i) => {
            const cx = g.left + slot * (i + .5)
            let up = 0, down = 0
            const dim = hover !== null ? hover !== i : picked != null && picked !== i
            return (
              <g key={i} opacity={dim ? .45 : 1} style={{ cursor: onPick ? 'pointer' : undefined }} tabIndex={onPick ? 0 : undefined} role={onPick ? 'button' : undefined} aria-label={onPick ? tipTitle(i) : undefined}
                onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} onClick={() => onPick?.(i)} onKeyDown={(e) => { if (e.key === 'Enter') onPick?.(i) }}>
                <rect x={cx - slot / 2} y={g.top} width={slot} height={g.bottom - g.top} fill="transparent" />
                {series.map((s, k) => {
                  const v = s.values[i] ?? 0
                  if (!v) return null
                  if (!stacked) return <path key={s.name} d={shape(cx - (per * bar + (per - 1) * 2) / 2 + k * (bar + 2), 0, v, true)} fill={s.color} />
                  const from = v > 0 ? up : down
                  if (v > 0) up += v; else down += v
                  const isLast = !series.slice(k + 1).some((n) => Math.sign(n.values[i] ?? 0) === Math.sign(v))
                  return <path key={s.name} d={shape(cx - bar / 2, from, from + v, isLast)} fill={s.color} stroke="var(--surface)" strokeWidth={from ? 1 : 0} />
                })}
                {written && (slot >= totalRoom || i === tallest) && totals[i]?.[0] ? <text className="total" x={cx} y={y(totals[i][0]) - 7} textAnchor="middle">{written[i]}</text> : null}
                {i % step === 0 && <text x={cx} y={height - 6} textAnchor="middle">{l}</text>}
              </g>
            )
          })}
        </svg>
      )}
      {hover !== null && <Tip x={g.left + slot * (hover + .5)} width={width} title={tipTitle(hover)} rows={series.map((s) => ({ name: s.name, color: s.color, value: tipFormat(s.values[hover] ?? 0) }))}>{tipExtra?.(hover)}</Tip>}
    </div>
  )
}

export function Legend({ items }: { items: { name: string; color: string; line?: boolean }[] }) {
  return <div className="legend">{items.map((i) => <span key={i.name}><i className={i.line ? 'key' : 'swatch'} style={{ background: i.color }} />{i.name}</span>)}</div>
}

/** One whole split into parts. Pair it with a Legend or a table that carries the numbers. */
export function SegmentBar({ parts, label }: { parts: { name: string; value: number; color: string; text: string }[]; label: string }) {
  return <div className="segbar" role="img" aria-label={`${label}: ${parts.map((p) => `${p.name} ${p.text}`).join(', ')}`}>{parts.filter((p) => p.value > 0).map((p) => <i key={p.name} title={`${p.name} ${p.text}`} style={{ flexGrow: p.value, flexBasis: 0, background: p.color }} />)}</div>
}

/** Ranked bars with the name and value written above each one. */
export function BarList({ items, onPick }: { items: { id: string; name: ReactNode; value: number; text: ReactNode; color?: string }[]; onPick?: (id: string) => void }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  return <div>{items.map((i) => {
    const inner = <><span className="row spread"><span className="truncate">{i.name}</span><b className="num">{i.text}</b></span><span className="bar"><i style={{ width: `${Math.max(0, i.value / max) * 100}%`, background: i.color ?? 'var(--c1)' }} /></span></>
    return onPick ? <button type="button" className="hbar" key={i.id} onClick={() => onPick(i.id)}>{inner}</button> : <div className="hbar" key={i.id}>{inner}</div>
  })}</div>
}

export function Sparkline({ values, width = 90, height = 26, color = 'var(--ink-3)' }: { values: number[]; width?: number; height?: number; color?: string }) {
  if (values.length < 2) return <svg width={width} height={height} aria-hidden />
  const low = Math.min(...values), span = Math.max(...values) - low || 1
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${(i / (values.length - 1)) * (width - 4) + 2},${height - 3 - ((v - low) / span) * (height - 6)}`).join('')
  return <svg width={width} height={height} aria-hidden><path d={d} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" /></svg>
}
