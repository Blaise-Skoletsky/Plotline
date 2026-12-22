import type { Plaid } from 'plaid'
import type { AccountKind, Cents, Holding, InvestmentActivity, IsoDate } from '@shared/types'
import type { BankAccount, BankInvestments, BankLiability, BankTransaction } from './bank'

/** Plaid's shapes, units and signs stop here. Plaid counts money out as positive. We count it as negative. */

const cents = (dollars: number): Cents => Math.round(dollars * 100) || 0
const centsOrNull = (dollars: number | null | undefined): Cents | null => dollars === null || dollars === undefined ? null : cents(dollars)
const fraction = (percent: number | null | undefined): number | null => percent === null || percent === undefined ? null : Math.round(percent * 1e4) / 1e6

const KINDS: Record<string, AccountKind> = { depository: 'cash', credit: 'credit', loan: 'loan', investment: 'investment', brokerage: 'investment' }

export function toAccount(a: Plaid.AccountBase, institution: string): BankAccount {
  const kind = KINDS[a.type] ?? 'other'
  const owed = kind === 'credit' || kind === 'loan'
  const current = a.balances.current ?? (owed ? 0 : a.balances.available ?? 0)
  return {
    id: a.account_id, name: a.name, officialName: a.official_name, institution, mask: a.mask, kind, subtype: a.subtype ?? a.type,
    balance: owed ? -cents(current) || 0 : cents(current), available: centsOrNull(a.balances.available), creditLimit: centsOrNull(a.balances.limit)
  }
}

/** Turns a bank's raw text into something readable when Plaid found no merchant. */
export function tidyName(text: string): string {
  const cleaned = text.replace(/\s*[#*/]+[\w-]*\d[\w-]*/g, ' ').replace(/[*/]{2,}/g, ' ').replace(/\s{2,}/g, ' ').trim() || text.trim()
  return cleaned === cleaned.toUpperCase() ? cleaned.toLowerCase().replace(/(^|[\s.-])\p{L}/gu, (letter) => letter.toUpperCase()) : cleaned
}

export function toTransaction(t: Plaid.Transaction): BankTransaction {
  return {
    id: t.transaction_id, accountId: t.account_id, replaces: t.pending_transaction_id, date: t.date, amount: -cents(t.amount) || 0, pending: t.pending,
    originalName: t.original_description || t.name, merchant: t.merchant_name || tidyName(t.name),
    primary: t.personal_finance_category?.primary ?? null, detailed: t.personal_finance_category?.detailed ?? null
  }
}

const ASSET_CLASSES: Record<string, Holding['assetClass']> = {
  equity: 'stock', etf: 'etf', 'mutual fund': 'mutual fund', 'fixed income': 'bond', cryptocurrency: 'crypto', cash: 'cash'
}

function activityType(type: string | null, subtype: string | null): InvestmentActivity['type'] {
  if (type === 'buy' || type === 'sell') return type
  // A fund's own gains, paid out to its owners, are taxed much like its dividends.
  if (/dividend|capital gain/.test(subtype ?? '')) return 'dividend'
  if (subtype?.includes('interest')) return 'interest'
  if (type === 'fee' || /fee|tax|expense/.test(subtype ?? '')) return 'fee'
  return 'transfer'
}

export function toInvestments(holdings: Plaid.Holding[], securities: Plaid.Security[], transactions: Plaid.InvestmentTransaction[], since: IsoDate, today: IsoDate): BankInvestments {
  const known = new Map(securities.map((s) => [s.security_id, s]))
  const isCash = (id: string | null): boolean => id !== null && known.get(id)?.type === 'cash'
  // A trade the bank called off is sent again as a cancellation. Neither one happened.
  const cancelled = new Set(transactions.flatMap((t) => t.type === 'cancel' ? [t.investment_transaction_id, t.cancel_transaction_id ?? ''] : []))
  const activity = transactions.filter((t) => !cancelled.has(t.investment_transaction_id)).map((t): BankInvestments['activity'][number] => {
    const type = activityType(t.type, t.subtype)
    const amount = t.amount ?? ((type === 'buy' || type === 'sell') && t.price && t.quantity ? Math.abs(t.quantity) * t.price * (type === 'buy' ? 1 : -1) : 0)
    const quantity = isCash(t.security_id) || type === 'dividend' || type === 'interest' || type === 'fee' ? 0 : t.quantity ?? 0
    return {
      id: t.investment_transaction_id, accountId: t.account_id, securityId: t.security_id !== null && known.has(t.security_id) ? t.security_id : null, date: t.date, type,
      name: t.name ?? known.get(t.security_id ?? '')?.name ?? 'Investment activity',
      quantity: type === 'buy' ? Math.abs(quantity) : type === 'sell' ? -Math.abs(quantity) : quantity, amount: -cents(amount) || 0,
      split: t.subtype === 'split'
    }
  })

  // Later entries win for the same day, so the bank's own price beats a closing price, which beats the price of one trade.
  const prices = new Map<string, BankInvestments['prices'][number]>()
  const addPrice = (securityId: string | null, date: IsoDate | null | undefined, price: number | null): void => {
    if (securityId && known.has(securityId) && !isCash(securityId) && price && price > 0) prices.set(`${securityId}|${date ?? today}`, { securityId, date: (date ?? today).slice(0, 10), price })
  }
  for (const t of transactions) if ((t.type === 'buy' || t.type === 'sell') && !cancelled.has(t.investment_transaction_id)) addPrice(t.security_id, t.date, t.price)
  for (const s of securities) addPrice(s.security_id, s.close_price_as_of, s.close_price)
  for (const h of holdings) addPrice(h.security_id, h.institution_price_as_of, h.institution_price)

  const merged = new Map<string, BankInvestments['holdings'][number]>()
  for (const h of holdings) {
    if (!known.has(h.security_id)) continue
    const price = h.institution_price ?? known.get(h.security_id)?.close_price ?? 0
    const quantity = h.quantity ?? 0
    const value = cents(h.institution_value ?? quantity * price)
    const key = `${h.account_id}|${h.security_id}`
    const earlier = merged.get(key)
    const basis = centsOrNull(h.cost_basis)
    merged.set(key, {
      accountId: h.account_id, securityId: h.security_id, price, quantity: quantity + (earlier?.quantity ?? 0), value: value + (earlier?.value ?? 0),
      costBasis: earlier ? (earlier.costBasis === null || basis === null ? null : earlier.costBasis + basis) : basis
    })
  }
  return {
    securities: securities.map((s) => ({ id: s.security_id, ticker: s.type === 'cash' ? null : s.ticker_symbol, name: s.name ?? s.ticker_symbol ?? 'Unnamed holding', assetClass: ASSET_CLASSES[s.type ?? ''] ?? 'other' })),
    prices: [...prices.values()], holdings: [...merged.values()], activity, activitySince: since
  }
}

export function toLiabilities(l: Plaid.LiabilitiesObject): BankLiability[] {
  const none = { apr: null, minimumPayment: null, nextDueDate: null, isOverdue: false, originalPrincipal: null, ytdInterest: null }
  return [
    ...(l.credit ?? []).flatMap((c): BankLiability[] => c.account_id === null ? [] : [{
      ...none, accountId: c.account_id, apr: fraction((c.aprs.find((a) => a.apr_type === 'purchase_apr') ?? c.aprs[0])?.apr_percentage),
      minimumPayment: centsOrNull(c.minimum_payment_amount), nextDueDate: c.next_payment_due_date, isOverdue: c.is_overdue ?? false
    }]),
    ...(l.student ?? []).flatMap((s): BankLiability[] => s.account_id === null ? [] : [{
      accountId: s.account_id, apr: fraction(s.interest_rate_percentage), minimumPayment: centsOrNull(s.minimum_payment_amount), nextDueDate: s.next_payment_due_date,
      isOverdue: s.is_overdue ?? false, originalPrincipal: centsOrNull(s.origination_principal_amount), ytdInterest: centsOrNull(s.ytd_interest_paid), lastPaymentDate: s.last_payment_date
    }]),
    ...(l.mortgage ?? []).map((m): BankLiability => ({
      accountId: m.account_id, apr: fraction(m.interest_rate.percentage), minimumPayment: centsOrNull(m.next_monthly_payment), nextDueDate: m.next_payment_due_date,
      isOverdue: (m.past_due_amount ?? 0) > 0, originalPrincipal: centsOrNull(m.origination_principal_amount), ytdInterest: centsOrNull(m.ytd_interest_paid), lastPaymentDate: m.last_payment_date
    })),
    ...(l.loan ?? []).map((o): BankLiability => ({
      ...none, accountId: o.account_id, apr: fraction(o.interest_rate?.percentage), minimumPayment: centsOrNull(o.next_payment_amount), nextDueDate: o.next_payment_due_date,
      originalPrincipal: centsOrNull(o.origination_principal_amount), ytdInterest: centsOrNull(o.ytd_interest_paid), lastPaymentDate: o.last_payment_date
    })),
    ...(l.line_of_credit ?? []).map((o): BankLiability => ({
      ...none, accountId: o.account_id, apr: fraction(o.interest_rate?.percentage ?? o.aprs[0]?.apr_percentage), minimumPayment: centsOrNull(o.minimum_payment_amount ?? o.next_payment_amount),
      nextDueDate: o.next_payment_due_date, isOverdue: (o.past_due_amount ?? 0) > 0
    }))
  ]
}
