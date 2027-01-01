import type { CategoryTotal, Cents } from '@shared/types'

export interface FlowNode { id: string; name: string; value: Cents; column: 0 | 1 | 2 | 3; group: string | null; categoryIds: string[]; inside?: { name: string; value: Cents }[]; x: number; y: number; height: number }
export interface FlowLink { id: string; from: FlowNode; to: FlowNode; value: Cents; fromY: number; toY: number; height: number }
export interface FlowLayout { nodes: FlowNode[]; links: FlowLink[]; height: number; nodeWidth: number }

export const savedNode = 'saved', drawnNode = 'drawn', hubNode = 'hub'
const nodeWidth = 10, smallShare = 0.012
/** Where each column sits across the drawing. The right side has the most labels, so it gets the most room. */
const across = [0, .22, .58, 1]

type Draft = Omit<FlowNode, 'x' | 'y' | 'height'>

/** Money in, through one total, out to groups and then categories, spaced for labels `text` pixels tall. A net refund counts as money in, so both sides always match. */
export function layoutFlow(totals: CategoryTotal[], left: number, right: number, text = 13): FlowLayout | null {
  const gap = text * 1.5
  const signed = totals.map((t) => ({ category: t.category, amount: t.category.kind === 'income' ? t.total : -t.total })).filter((t) => t.amount !== 0)
  const sources: Draft[] = signed.filter((t) => t.amount > 0).sort((a, b) => b.amount - a.amount)
    .map((t) => ({ id: `in:${t.category.id}`, name: t.category.kind === 'income' ? t.category.name : `${t.category.name} refunds`, value: t.amount, column: 0, group: null, categoryIds: [t.category.id] }))
  const moneyIn = sources.reduce((s, n) => s + n.value, 0)
  const spent = signed.filter((t) => t.amount < 0).map((t) => ({ category: t.category, amount: -t.amount })).sort((a, b) => b.amount - a.amount)
  const moneyOut = spent.reduce((s, t) => s + t.amount, 0)
  const total = Math.max(moneyIn, moneyOut)
  if (!total) return null
  if (moneyOut > moneyIn) sources.push({ id: drawnNode, name: 'From savings', value: moneyOut - moneyIn, column: 0, group: null, categoryIds: [] })

  const byGroup = Map.groupBy(spent, (t) => t.category.group)
  const groups: Draft[] = [...byGroup].map(([group, rows]) => ({ id: `group:${group}`, name: group, value: rows.reduce((s, r) => s + r.amount, 0), column: 2 as const, group, categoryIds: rows.map((r) => r.category.id) })).sort((a, b) => b.value - a.value)
  const categories: Draft[] = groups.flatMap((g) => {
    const rows = byGroup.get(g.group ?? '') ?? []
    const small = rows.filter((r) => r.amount < total * smallShare)
    const merged = small.length > 1 ? small : []
    const nodes: Draft[] = rows.filter((r) => !merged.includes(r)).map((r) => ({ id: `out:${r.category.id}`, name: r.category.name, value: r.amount, column: 3, group: g.group, categoryIds: [r.category.id] }))
    if (merged.length) nodes.push({ id: `small:${g.group}`, name: `${merged.length} smaller`, value: merged.reduce((s, r) => s + r.amount, 0), column: 3, group: g.group, categoryIds: merged.map((r) => r.category.id), inside: merged.map((r) => ({ name: r.category.name, value: r.amount })) })
    return nodes
  })
  const ends = moneyIn > moneyOut ? [{ id: savedNode, name: 'Saved', value: moneyIn - moneyOut, column: 2 as const, group: null, categoryIds: [] }, ...groups] : groups
  const hub: Draft = { id: hubNode, name: 'Money in', value: total, column: 1, group: null, categoryIds: [] }

  const columns = [sources, [hub], ends, categories]
  const height = Math.max(400, ...columns.map((c) => c.length * text * 2.3))
  const scale = Math.min(...columns.map((c) => (height - (c.length - 1) * gap) / total))
  const nodes = columns.flatMap((column, i) => {
    const used = column.reduce((s, n) => s + n.value * scale, 0) + (column.length - 1) * gap
    let y = i === 3 ? height - used : (height - used) / 2
    return column.map((n): FlowNode => { const placed = { ...n, x: left + (right - left - nodeWidth) * (across[i] ?? 0), y, height: n.value * scale }; y += placed.height + gap; return placed })
  })

  const byId = new Map(nodes.map((n) => [n.id, n]))
  const filled = new Map<string, number>()
  const links: FlowLink[] = []
  const join = (fromId: string, toId: string, value: Cents) => {
    const from = byId.get(fromId), to = byId.get(toId)
    if (!from || !to) return
    const fromUsed = filled.get(`${fromId}>`) ?? 0, toUsed = filled.get(`>${toId}`) ?? 0
    links.push({ id: `${fromId}>${toId}`, from, to, value, fromY: from.y + fromUsed, toY: to.y + toUsed, height: value * scale })
    filled.set(`${fromId}>`, fromUsed + value * scale)
    filled.set(`>${toId}`, toUsed + value * scale)
  }
  for (const s of sources) join(s.id, hubNode, s.value)
  for (const e of ends) join(hubNode, e.id, e.value)
  for (const c of categories) join(`group:${c.group}`, c.id, c.value)
  return { nodes, links, height, nodeWidth }
}
