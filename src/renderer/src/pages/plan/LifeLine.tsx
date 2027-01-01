import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { scaleLinear } from 'd3-scale'
import { area, curveMonotoneX, line } from 'd3-shape'
import { Sunset, type LucideIcon } from 'lucide-react'
import { Tip, useWidth } from '@ui'
import type { Plan, PlanEvent, PlanYear, Projection } from '@shared/plan'
import { dollars, shortDollars } from '../../format'
import { specOf } from './eventSpecs'

export interface ShownLine { id: string; name: string; color: string; projection: Projection; ownEvents: PlanEvent[] }
export const RETIREMENT = 'retirement'

/** The end of one year, or where things stand now. */
type Point = Pick<PlanYear, 'age' | 'netWorth' | 'toToday' | 'shortfall' | 'homes'> & { year: number | null }

interface Pin { id: string; name: string; age: number; icon: LucideIcon; color: string | null; short: number | null; years: PlanYear[] }
interface Drag { id: string; key: string; startX: number; moved: boolean; rows: number; domain: [number, number] }

const LANE = 32, MAX_LANES = 4, PIN = 26, LEFT = 58, RIGHT = 22, TOP = 14, AXIS = 26

interface Place { lane: number; x: number; labeled: boolean; flip: boolean }

/**
 * Puts each pin in the first row where it does not touch the one before it. When that takes more than MAX_LANES rows,
 * pins in a crowd show icons only, then every pin does, and pins that still don't fit slide right.
 */
function placePins(pins: Pin[], x: (age: number) => number, width: number): Map<string, Place> {
  const sorted = pins.toSorted((a, b) => a.age - b.age)
  const inCrowd = (age: number) => sorted.filter((p) => Math.abs(p.age - age) <= 3).length > MAX_LANES
  const attempt = (labeled: (p: Pin) => boolean, maxLanes: number) => {
    const ends: number[] = [], places = new Map<string, Place>()
    for (const p of sorted) {
      const withLabel = labeled(p), size = withLabel ? PIN + 14 + labelOf(p).length * 6.9 : PIN
      const center = x(p.age), flip = withLabel && center - PIN / 2 + size > width
      let from = flip ? center + PIN / 2 - size : center - PIN / 2
      let lane = ends.findIndex((end) => end + 6 <= from)
      if (lane < 0 && ends.length < maxLanes) lane = ends.length
      let at = center
      if (lane < 0) { lane = ends.indexOf(Math.min(...ends)); at += ends[lane]! + 3 - from; from = ends[lane]! + 3 }
      ends[lane] = from + size
      places.set(p.id, { lane, x: at, labeled: withLabel, flip })
    }
    return places
  }
  const rows = (places: Map<string, Place>) => Math.max(0, ...[...places.values()].map((p) => p.lane + 1))
  const all = attempt(() => true, Infinity)
  if (rows(all) <= MAX_LANES) return all
  const some = attempt((p) => !inCrowd(p.age), MAX_LANES)
  return [...some.values()].every((p) => !p.labeled || Math.abs(p.x - x(sorted.find((o) => some.get(o.id) === p)!.age)) < 1) ? some : attempt(() => false, MAX_LANES)
}

/** Net worth from now to the end of the plan, with the events under it. Events and retirement can be dragged to another age. */
export function LifeLine({ plan, base, lines, inToday, height, onMove, onOpen }: {
  plan: Plan; base: Projection; lines: ShownLine[]; inToday: boolean; height: number
  onMove: (id: string, age: number, editKey: string) => void; onOpen: (id: string) => void
}) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState<number | null>(null)
  const drag = useRef<Drag | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const { years } = base
  const { startAge } = plan
  /** Now sits one step before the first year, whose figure is for the end of it. */
  const now = startAge - 1
  const steps = Math.max(1, years.length)
  const endAge = startAge + years.length - 1

  const value = (y: Pick<Point, 'netWorth' | 'toToday'>) => (inToday ? y.netWorth * y.toToday : y.netWorth)
  const series = useMemo(() => {
    const pointsOf = (p: Projection): Point[] => [{ age: now, year: null, netWorth: p.startNetWorth, toToday: 1, shortfall: 0, homes: [] }, ...p.years]
    return [{ id: 'plan', color: 'var(--line-color)', points: pointsOf(base) }, ...lines.map((l) => ({ id: l.id, color: l.color, points: pointsOf(l.projection) }))]
  }, [base, lines, now])
  const own = series[0]!.points
  const all = series.flatMap((s) => s.points.map(value))
  let low = Math.min(0, ...all), high = Math.max(1, ...all)
  if (drag.current) { low = Math.min(low, drag.current.domain[0]); high = Math.max(high, drag.current.domain[1]) }

  const right = Math.max(LEFT + 1, width - RIGHT), bottom = height - AXIS
  const x = (age: number) => LEFT + ((age - now) / steps) * (right - LEFT)
  const y = scaleLinear().domain([low, scaleLinear().domain([0, high]).nice(4).domain()[1] ?? high]).range([bottom, TOP])
  const floor = y(Math.max(0, y.domain()[0] ?? 0))
  const path = line<Point>().x((d) => x(d.age)).y((d) => y(value(d))).curve(curveMonotoneX)
  const fill = area<Point>().x((d) => x(d.age)).y0(floor).y1((d) => y(value(d))).curve(curveMonotoneX)

  const pins: Pin[] = [
    ...plan.events.filter((e) => e.enabled).map((e): Pin => ({ id: e.id, name: e.name, age: e.age, icon: specOf(e.type).icon, color: null, short: shortOf(years, e.id), years })),
    ...(plan.assumptions.retirementAge <= endAge ? [{ id: RETIREMENT, name: 'Retire', age: plan.assumptions.retirementAge, icon: Sunset, color: null, short: null, years }] : []),
    ...lines.flatMap((l) => l.ownEvents.map((e): Pin => ({ id: e.id, name: e.name, age: e.age, icon: specOf(e.type).icon, color: l.color, short: shortOf(l.projection.years, e.id), years: l.projection.years })))
  ].filter((p, i, list) => p.age <= endAge && list.findIndex((o) => o.id === p.id) === i)
  const places = placePins(pins, (age) => x(Math.max(startAge, age)), width)
  const placed = pins.map((p) => ({ ...p, center: x(Math.max(startAge, p.age)), ...places.get(p.id)! }))
  /** The strip under the axis never shrinks during a drag, so the page below holds still. */
  const rows = Math.max(1, drag.current?.rows ?? 0, ...placed.map((p) => p.lane + 1))

  const ageAt = (clientX: number) => {
    const box = ref.current!.getBoundingClientRect()
    return Math.round(Math.min(endAge, Math.max(now, now + ((clientX - box.left - LEFT) / (right - LEFT)) * steps)))
  }
  const dragHandlers = (pin: Pin) => ({
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = { id: pin.id, key: `drag:${pin.id}:${e.timeStamp}`, startX: e.clientX, moved: false, rows, domain: [y.domain()[0] ?? 0, y.domain()[1] ?? 1] }
    },
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      const d = drag.current
      if (!d || d.id !== pin.id) return
      if (!d.moved && Math.abs(e.clientX - d.startX) < 4) return
      if (!d.moved) { d.moved = true; setDragging(pin.id) }
      const age = Math.max(startAge, ageAt(e.clientX))
      setHover(age - now)
      if (age !== pin.age) onMove(pin.id, age, d.key)
    },
    onPointerUp: () => { if (drag.current?.moved) { suppressClick.current = true; setTimeout(() => { suppressClick.current = false }) } drag.current = null; setDragging(null); setHover(null) },
    onPointerCancel: () => { drag.current = null; setDragging(null); setHover(null) },
    onClick: () => { if (!suppressClick.current) onOpen(pin.id) },
    onKeyDown: (e: KeyboardEvent) => {
      const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      if (!by) return
      e.preventDefault()
      const age = Math.min(endAge, Math.max(startAge, pin.age + by * (e.shiftKey ? 5 : 1)))
      if (age !== pin.age) onMove(pin.id, age, `keys:${pin.id}`)
    }
  })
  const suppressClick = useRef(false)

  const point = hover === null ? null : own[Math.min(steps, hover)]
  const short = years.filter((d) => d.shortfall > 0)
  const tickStep = (right - LEFT) / steps < 9 ? 10 : 5
  const ticks = years.filter((d) => d.age % tickStep === 0 && d.age - startAge >= 2)

  return (
    <div className="lifeline chart" ref={ref} data-dragging={dragging ? '' : undefined}>
      {width > 0 && <>
        <svg height={height} role="img" tabIndex={0} aria-label={`Net worth from now to age ${endAge}. Use the arrow keys to read each year.`}
          onPointerMove={(e) => setHover(ageAt(e.clientX) - now)} onPointerLeave={() => setHover(null)} onBlur={() => setHover(null)}
          onKeyDown={(e) => { const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (by) { e.preventDefault(); setHover((h) => Math.min(steps, Math.max(0, (h ?? -by) + by))) } }}>
          {y.ticks(4).map((t) => <g key={t}><line className="grid" x1={LEFT} x2={right} y1={y(t)} y2={y(t)} /><text x={LEFT - 10} y={y(t) + 4} textAnchor="end">{shortDollars(t)}</text></g>)}
          <text x={LEFT} y={height - 7} textAnchor="middle">Now</text>
          {ticks.map((d) => <text key={d.age} x={x(d.age)} y={height - 7} textAnchor="middle">{d.age}</text>)}
          <g className="reveal">
            <path className="ground" d={fill(own) ?? ''} />
            {series.slice(1).map((s) => <path key={s.id} className="what-if-line" d={path(s.points) ?? ''} style={{ stroke: s.color }} />)}
            <path className="life" d={path(own) ?? ''} />
          </g>
          {placed.map((p) => { const at = p.years[Math.max(0, p.age - startAge)]; return at && (
            <g key={p.id} className="stem" data-active={dragging === p.id ? '' : undefined} style={p.color ? { color: p.color } : undefined}>
              <line x1={p.center} x2={p.center} y1={y(value(at))} y2={bottom} /><circle cx={p.center} cy={y(value(at))} r={4.5} />
            </g>
          ) })}
          {short.map((d) => <line key={d.age} className="short" x1={x(Math.max(startAge, d.age - 0.5))} x2={x(Math.min(endAge, d.age + 0.5))} y1={bottom} y2={bottom} />)}
          {point && <g pointerEvents="none"><line className="cross" x1={x(point.age)} x2={x(point.age)} y1={TOP} y2={bottom} />
            {series.map((s) => { const at = s.points[point.age - now]; return at && <circle key={s.id} cx={x(point.age)} cy={y(value(at))} r={4.5} style={{ fill: s.color }} className="read" /> })}</g>}
        </svg>
        <div className="pins" style={{ height: rows * LANE + 4 }}>
          {placed.map((p) => {
            const { icon: Icon, lane } = p
            return (
              <button key={p.id} type="button" className="pin" data-flip={p.flip ? '' : undefined} data-icon-only={p.labeled ? undefined : ''} data-short={p.short !== null ? '' : undefined} data-active={dragging === p.id ? '' : undefined}
                aria-label={`${p.name} at age ${p.age}${p.short !== null ? `, ${dollars(p.short)} short` : ''}. Left and right arrow keys move it, Enter opens it.`}
                style={{ top: lane * LANE, zIndex: rows - lane, left: p.flip ? undefined : p.x - PIN / 2, right: p.flip ? width - p.x - PIN / 2 : undefined, ...(p.color && { '--pin': p.color }) }} {...dragHandlers(p)}>
                {Math.abs(p.x - p.center) < 1 && <i style={{ height: lane * LANE + 8 }} />}<span className="dot"><Icon size={15} strokeWidth={2.2} /></span><span className="name">{labelOf(p)}</span>
              </button>
            )
          })}
        </div>
      </>}
      {point && <Tip x={x(point.age)} width={width} title={point.year === null ? 'Now' : `Age ${point.age}, ${point.year}`} rows={series.map((s) => ({ name: lines.find((l) => l.id === s.id)?.name ?? 'Your plan', color: s.id === 'plan' ? 'var(--ink)' : s.color, value: dollars(value(s.points[point.age - now] ?? point)) }))}>
        {series.map((s) => { const at = s.points[point.age - now]; return at && at.homes.length > 0 && <div key={s.id} className="small muted">{dollars(at.homes.reduce((sum, h) => sum + h.value - h.owed, 0) * (inToday ? at.toToday : 1))} of {s.id === 'plan' ? 'your plan' : (lines.find((l) => l.id === s.id)?.name ?? 'it')} is home equity</div> })}
        {point.shortfall > 0 && <div className="loss">Short {dollars(point.shortfall * (inToday ? point.toToday : 1))}</div>}
      </Tip>}
    </div>
  )
}

/** The same lines as the big chart, without axes or events. */
export function MiniLine({ base, lines, inToday }: { base: Projection; lines: ShownLine[]; inToday: boolean }) {
  const [ref, width] = useWidth()
  const height = 48
  const all = [...lines, { id: 'plan', color: 'var(--line-color)', projection: base }].map((l) => ({ id: l.id, color: l.color, values: [l.projection.startNetWorth, ...l.projection.years.map((y) => y.netWorth * (inToday ? y.toToday : 1))] }))
  const values = all.flatMap((l) => l.values)
  const x = scaleLinear().domain([0, base.years.length]).range([0, width]), y = scaleLinear().domain([Math.min(0, ...values), Math.max(1, ...values)]).range([height - 2, 2])
  const path = line<number>().x((_, i) => x(i)).y((v) => y(v)).curve(curveMonotoneX)
  return <div className="mini" ref={ref}>{width > 0 && <svg width={width} height={height}>{all.map((l) => <path key={l.id} d={path(l.values) ?? ''} style={{ stroke: l.color, ...(l.id === 'plan' && { strokeWidth: 2.5 }) }} />)}</svg>}</div>
}

const labelOf = (pin: Pin) => { const name = pin.name.length > 24 ? `${pin.name.slice(0, 23)}…` : pin.name; return `${name} ${pin.age}` }
const shortOf = (years: PlanYear[], id: string) => { for (const y of years) for (const n of y.notAffordable) if (n.id === id) return n.short; return null }
