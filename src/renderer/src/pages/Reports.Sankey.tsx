import { useState } from 'react'
import type { CategoryTotal } from '@shared/types'
import { Tip, useWidth } from '@ui'
import { money, percent } from '../format'
import { drawnNode, layoutFlow, savedNode, type FlowNode } from './Reports.layout'

const clip = (name: string, room: number) => (name.length > room ? `${name.slice(0, room - 1).trimEnd()}…` : name)

export function Sankey({ totals, groupColor, onOpen }: { totals: CategoryTotal[]; groupColor: (group: string) => string; onOpen: (categoryIds: string[]) => void }) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState<string | null>(null)
  const narrow = width < 800, text = width >= 1300 ? 16 : narrow ? 13 : 14
  const layout = width ? layoutFlow(totals, text * (narrow ? 9 : 13), width - text * (narrow ? 12 : 16), text) : null
  const color = (n: FlowNode) => n.group ? groupColor(n.group) : n.id === savedNode ? 'var(--gain)' : n.id === drawnNode ? 'var(--loss)' : 'var(--ink-3)'
  const active = layout?.nodes.find((n) => n.id === hover)
  const touches = (link: { from: FlowNode; to: FlowNode }) => !active || link.from.id === active.id || link.to.id === active.id
  const total = layout?.nodes.find((n) => n.column === 1)?.value ?? 1
  return (
    <div className="chart an-sankey" ref={ref} style={{ minHeight: 400, fontSize: text }}>
      {layout && (
        <svg height={layout.height + 8} viewBox={`0 -4 ${width} ${layout.height + 8}`} role="group" aria-label="Where money came from and where it went" onPointerLeave={() => setHover(null)}>
          {layout.links.map((l) => {
            const x0 = l.from.x + layout.nodeWidth, x1 = l.to.x, mid = (x0 + x1) / 2
            const tint = color(l.to.column === 1 ? l.from : l.to)
            return <path key={l.id} className="an-ribbon" fill={tint} opacity={touches(l) ? (active ? .42 : .24) : .08}
              d={`M${x0},${l.fromY}C${mid},${l.fromY} ${mid},${l.toY} ${x1},${l.toY}V${l.toY + l.height}C${mid},${l.toY + l.height} ${mid},${l.fromY + l.height} ${x0},${l.fromY + l.height}Z`} />
          })}
          {layout.nodes.map((n) => {
            const before = n.column === 0, middle = n.y + n.height / 2
            const canOpen = n.categoryIds.length > 0
            const room = n.column === 0 ? (narrow ? 11 : 16) : n.column === 3 ? (narrow ? 14 : 20) : narrow ? 17 : 22
            return (
              <g key={n.id} tabIndex={0} role={canOpen ? 'button' : 'img'} aria-label={`${n.name}, ${money(n.value)}`}
                onPointerEnter={() => setHover(n.id)} onFocus={() => setHover(n.id)} onBlur={() => setHover(null)}
                onClick={() => canOpen && onOpen(n.categoryIds)} onKeyDown={(e) => { if (e.key === 'Enter' && canOpen) onOpen(n.categoryIds) }}>
                <rect x={before ? 0 : n.x - 6} y={middle - Math.max(n.height + 6, text * 1.5) / 2} width={before ? n.x + 20 : text * 13} height={Math.max(n.height + 6, text * 1.5)} fill="transparent" />
                <rect x={n.x} y={n.y} width={layout.nodeWidth} height={Math.max(1.5, n.height)} rx={Math.min(3, n.height / 2)} fill={color(n)} />
                <text x={before ? n.x - 8 : n.x + layout.nodeWidth + 8} y={middle + text * .35} textAnchor={before ? 'end' : 'start'}>{clip(n.name, room)}{!(narrow && n.column === 2) && <> <tspan className="v">{money(n.value)}</tspan></>}</text>
              </g>
            )
          })}
        </svg>
      )}
      {active && <div style={{ position: 'absolute', left: 0, right: 0, top: Math.max(0, active.y - 10) }}><Tip x={active.x + (active.column === 3 ? 0 : 40)} width={width} title={active.name} rows={[{ name: `${percent(active.value / total, 0)} of money in`, color: color(active), value: money(active.value) }]}>
        {active.inside && <div className="an-rest">{active.inside.map((c) => <div className="l" key={c.name}><span>{c.name}</span><b>{money(c.value)}</b></div>)}</div>}
      </Tip></div>}
    </div>
  )
}
