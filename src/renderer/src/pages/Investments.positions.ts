import type { Cents, Holding } from '@shared/types'

/** One row on the page: a holding in one account, or the same ticker added up across accounts. */
export interface Position {
  id: string
  ticker: string | null
  name: string
  assetClass: Holding['assetClass']
  quantity: number
  price: number
  value: Cents
  /** Null when any part has no cost on file, so a gain is never worked out from half the cost. */
  cost: Cents | null
  gain: Cents | null
  gainShare: number | null
  dayChange: Cents | null
  dayShare: number | null
  prices: Holding['prices']
  parts: Holding[]
}

const total = (values: (number | null)[]) => values.reduce<number | null>((t, v) => (t === null || v === null ? null : t + v), 0)

function position(id: string, parts: Holding[]): Position | null {
  const largest = parts.toSorted((a, b) => b.value - a.value)[0]
  if (!largest) return null
  const value = parts.reduce((t, h) => t + h.value, 0)
  const cash = largest.assetClass === 'cash'
  const cost = cash ? null : total(parts.map((h) => h.costBasis))
  const dayChange = cash ? null : total(parts.map((h) => h.dayChange))
  const gain = cost === null ? null : value - cost
  return {
    id, ticker: largest.ticker, name: largest.name, assetClass: largest.assetClass, quantity: parts.reduce((t, h) => t + h.quantity, 0), price: largest.price, value,
    cost, gain, gainShare: gain !== null && cost ? gain / cost : null, dayChange, dayShare: dayChange !== null && value !== dayChange ? dayChange / (value - dayChange) : null, prices: largest.prices, parts
  }
}

export function positions(holdings: Holding[], merged: boolean): Position[] {
  const groups = Map.groupBy(holdings, (h) => (merged ? h.ticker ?? h.name : h.id))
  return [...groups].flatMap(([id, parts]) => position(id, parts) ?? [])
}

/** Totals over the holdings that have the number, plus what was left out. */
export function portfolioTotals(holdings: Holding[]) {
  const invested = holdings.filter((h) => h.assetClass !== 'cash')
  const known = invested.filter((h) => h.costBasis !== null)
  const cost = known.reduce((t, h) => t + (h.costBasis ?? 0), 0)
  const gain = known.reduce((t, h) => t + h.value, 0) - cost
  const missing = invested.filter((h) => h.costBasis === null)
  const priced = invested.filter((h) => h.dayChange !== null)
  const value = holdings.reduce((t, h) => t + h.value, 0)
  const day = priced.length ? priced.reduce((t, h) => t + (h.dayChange ?? 0), 0) : null
  return { value, cost, gain: known.length ? gain : null, gainShare: cost > 0 ? gain / cost : null, missing, missingValue: missing.reduce((t, h) => t + h.value, 0), day, dayShare: day !== null && value !== day ? day / (value - day) : null }
}
