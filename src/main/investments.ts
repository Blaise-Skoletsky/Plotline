import type { Cents, Holding, InvestmentActivity, IsoDate, Portfolio } from '@shared/types'
import { addDays, addMonths, daysBetween } from './dates'
import type { Database } from './db'
import { dailyBalances, historyStart } from './networth'

/** Accounts where growth is taxed on the way out or never, so sales and dividends inside them are not this year's income. */
const SHELTERED = /401|403|457|ira\b|roth|keogh|pension|profit sharing|thrift|retirement|hsa|health|529|education/i
const ROTH = /roth/i
const NOT_RETIREMENT = /529|education/i

export const taxTreatment = (subtype: string): 'taxable' | 'pretax' | 'roth' =>
  ROTH.test(subtype) ? 'roth' : SHELTERED.test(subtype) && !NOT_RETIREMENT.test(subtype) ? 'pretax' : 'taxable'
export const isSheltered = (subtype: string): boolean => SHELTERED.test(subtype)

export function getPortfolio(db: Database, today: IsoDate): Portfolio {
  const prices = new Map<string, { date: IsoDate; price: number }[]>()
  for (const { securityId, date, price } of db.all<{ securityId: string; date: IsoDate; price: number }>('SELECT security_id AS securityId, date, price FROM prices ORDER BY security_id, date')) {
    const list = prices.get(securityId)
    if (list) list.push({ date, price })
    else prices.set(securityId, [{ date, price }])
  }
  const holdings = db.all<Omit<Holding, 'dayChange' | 'prices' | 'id'> & { securityId: string }>(`
    SELECT h.account_id AS accountId, COALESCE(a.user_name, a.name) AS accountName, s.id AS securityId, s.ticker, s.name, s.asset_class AS assetClass,
      h.quantity, h.price, h.value, h.cost_basis AS costBasis
    FROM holdings h JOIN securities s ON s.id = h.security_id JOIN accounts a ON a.id = h.account_id
    WHERE a.hidden = 0 ORDER BY h.value DESC`)
    .map(({ securityId, ...h }): Holding => {
      const history = prices.get(securityId) ?? []
      const latest = history.at(-1)
      // An older price, such as one from a trade months ago, would not be a change for the day.
      const previous = history.findLast((p, i) => i < history.length - 1 && daysBetween(p.date, latest!.date) <= 7)
      return { ...h, id: `${h.accountId}:${securityId}`, dayChange: previous ? Math.round(h.quantity * (latest!.price - previous.price) * 100) : null, prices: history }
    })
  const activity = db.all<InvestmentActivity>(`
    SELECT v.id, COALESCE(a.user_name, a.name) AS accountName, v.date, v.type, s.ticker, v.name, ABS(v.quantity) AS quantity, v.amount
    FROM activity v JOIN accounts a ON a.id = v.account_id LEFT JOIN securities s ON s.id = v.security_id
    WHERE a.hidden = 0 ORDER BY v.date DESC, v.id`)
  const start = historyStart(db, today)
  const lines = [...dailyBalances(db, start, today, { kind: 'investment' }).values()]
  const history = lines.length === 0 ? [] : Array.from({ length: daysBetween(start, today) + 1 }, (_, day) =>
    ({ date: addDays(start, day), value: lines.reduce((total, line) => total + line[day]!, 0) }))
  return { holdings, activity, history }
}

export interface Trade { date: IsoDate; quantity: number; amount: Cents; basisKnown: boolean; split?: boolean }
export interface Gains { shortTerm: Cents; longTerm: Cents; incomplete: boolean }

/**
 * First in, first out. `trades` is one security in one account, oldest first. Buys have a positive quantity, sales a negative one.
 * Shares that arrived without a price, or were sold without being on file, have no known gain and mark the result incomplete.
 */
export function realizedGains(trades: Trade[], year: number): Gains {
  const lots: { date: IsoDate; quantity: number; costEach: number | null }[] = []
  const gains: Gains = { shortTerm: 0, longTerm: 0, incomplete: false }
  for (const trade of trades) {
    const held = lots.reduce((sum, lot) => sum + lot.quantity, 0)
    if (trade.split && held > 0 && held + trade.quantity > 0) {
      const growth = (held + trade.quantity) / held
      for (const lot of lots) {
        lot.quantity *= growth
        if (lot.costEach !== null) lot.costEach /= growth
      }
      continue
    }
    if (trade.quantity > 0) {
      lots.push({ date: trade.date, quantity: trade.quantity, costEach: trade.basisKnown ? -trade.amount / trade.quantity : null })
      continue
    }
    const counts = trade.basisKnown && trade.date.startsWith(`${year}-`)
    const proceedsEach = trade.amount / -trade.quantity
    let left = -trade.quantity
    let short = 0
    let long = 0
    while (left > 1e-6) {
      const lot = lots[0]
      if (!lot) {
        if (counts) gains.incomplete = true
        break
      }
      const used = Math.min(left, lot.quantity)
      if (counts) {
        if (lot.costEach === null) gains.incomplete = true
        else if (trade.date > addMonths(lot.date, 12)) long += used * (proceedsEach - lot.costEach)
        else short += used * (proceedsEach - lot.costEach)
      }
      lot.quantity -= used
      left -= used
      if (lot.quantity <= 1e-6) lots.shift()
    }
    gains.shortTerm += Math.round(short)
    gains.longTerm += Math.round(long)
  }
  return gains
}

export function taxableGains(db: Database, year: number): Gains {
  const total: Gains = { shortTerm: 0, longTerm: 0, incomplete: false }
  const trades = new Map<string, Trade[]>()
  const rows = db.all<{ accountId: string; securityId: string; subtype: string; type: string; date: IsoDate; quantity: number; amount: number; isSplit: number }>(`
    SELECT v.account_id AS accountId, v.security_id AS securityId, a.subtype, v.type, v.date, v.quantity, v.amount, v.is_split AS isSplit
    FROM activity v JOIN accounts a ON a.id = v.account_id JOIN securities s ON s.id = v.security_id
    WHERE a.hidden = 0 AND v.quantity <> 0 AND s.asset_class <> 'cash' ORDER BY v.date, v.quantity DESC, v.id`)
  for (const row of rows) {
    if (isSheltered(row.subtype)) continue
    const key = `${row.accountId}|${row.securityId}`
    const isTrade = row.type === 'buy' || row.type === 'sell'
    if (row.type === 'sell' && row.amount === 0 && row.date.startsWith(`${year}-`)) total.incomplete = true
    const trade = { date: row.date, quantity: row.quantity, amount: row.amount, basisKnown: isTrade && row.amount !== 0, split: row.isSplit === 1 }
    const list = trades.get(key)
    if (list) list.push(trade)
    else trades.set(key, [trade])
  }
  const held = new Map(db.all<{ id: string; quantity: number }>("SELECT account_id || '|' || security_id AS id, quantity FROM holdings").map((h) => [h.id, h.quantity]))
  for (const [key, list] of trades) {
    // Shares the trades on file do not explain were there before them. They are sold first, and nobody told us what they cost.
    const bought = list.reduce((sum, t) => sum + Math.max(t.quantity, 0), 0)
    const now = held.get(key) ?? 0
    const older = now - list.reduce((sum, t) => sum + t.quantity, 0)
    if (older > (now + bought) * 1e-3) list.unshift({ date: list[0]!.date, quantity: older, amount: 0, basisKnown: false })
    const gains = realizedGains(list, year)
    total.shortTerm += gains.shortTerm
    total.longTerm += gains.longTerm
    total.incomplete ||= gains.incomplete
  }
  return total
}
