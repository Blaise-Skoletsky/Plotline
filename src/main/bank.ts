import type { AccountKind, Cents, Holding, InvestmentActivity, IsoDate } from '@shared/types'
import { reclassify } from './classify'
import type { Database } from './db'
import { takeSnapshots } from './networth'
import { refreshRecurring } from './recurring'

/** What a bank reports, already in our units and signs. Plaid and the demo both produce this. */
export interface BankAccount {
  id: string
  name: string
  officialName: string | null
  institution: string
  mask: string | null
  kind: AccountKind
  subtype: string
  balance: Cents
  available: Cents | null
  creditLimit: Cents | null
}
export interface BankTransaction {
  id: string
  accountId: string
  /** The pending transaction this one settles. */
  replaces: string | null
  date: IsoDate
  amount: Cents
  pending: boolean
  originalName: string
  merchant: string
  primary: string | null
  detailed: string | null
}
export interface BankInvestments {
  securities: { id: string; ticker: string | null; name: string; assetClass: Holding['assetClass'] }[]
  prices: { securityId: string; date: IsoDate; price: number }[]
  holdings: { accountId: string; securityId: string; quantity: number; price: number; value: Cents; costBasis: Cents | null }[]
  /** Everything from `activitySince` on. Rows we hold in that window that are missing here are deleted. */
  activity: { id: string; accountId: string; securityId: string | null; date: IsoDate; type: InvestmentActivity['type']; name: string; quantity: number; amount: Cents; split?: boolean }[]
  activitySince: IsoDate
}
export interface BankLiability {
  accountId: string
  apr: number | null
  minimumPayment: Cents | null
  nextDueDate: IsoDate | null
  isOverdue: boolean
  originalPrincipal: Cents | null
  ytdInterest: Cents | null
  /** Says which year `ytdInterest` is about. In January a bank can still be reporting December. */
  lastPaymentDate?: IsoDate | null
}
export interface BankBatch {
  accounts: BankAccount[]
  transactions: BankTransaction[]
  removed: string[]
  cursor: string | null
  /** Null when this bank has none, or did not answer this time. What we hold stays as it is. */
  investments: BankInvestments | null
  liabilities: BankLiability[] | null
}
export interface ApplyOptions {
  today: IsoDate
  now: string
  /** Transactions older than this arrive already reviewed, so a first import is not a pile of homework. */
  reviewedBefore: IsoDate | null
  snapshots: boolean
}

/**
 * Writes one bank's news in a single database transaction, cursor included. Applying the same batch again
 * changes nothing, so a crash at any point is repaired by the next sync.
 */
export function applyBankBatch(db: Database, connectionId: string, batch: BankBatch, options: ApplyOptions): { added: number; modified: number; removed: number } {
  return db.transaction(() => {
    batch.accounts.forEach((account, position) => upsertAccount(db, connectionId, account, position, options.now))
    const counts = { added: 0, modified: 0, removed: 0 }
    const touched: string[] = []
    for (const transaction of batch.transactions) {
      const { id, outcome } = upsertTransaction(db, transaction, options.reviewedBefore)
      if (outcome === 'same') continue
      counts[outcome]++
      touched.push(id)
    }
    // Last, so a posted transaction has already taken over the row of the pending one it settles.
    for (const id of batch.removed) counts.removed += db.run('DELETE FROM transactions WHERE bank_id = ?', id)
    if (batch.investments) applyInvestments(db, batch.accounts, batch.investments)
    if (batch.liabilities) applyLiabilities(db, batch.liabilities, options.today)
    db.run("UPDATE connections SET cursor = ?, status = 'ok', error = NULL, last_synced_at = ? WHERE id = ?", batch.cursor, options.now, connectionId)
    if (touched.length) reclassify(db, touched)
    refreshRecurring(db, options.today)
    if (options.snapshots) takeSnapshots(db, batch.accounts.map((a) => a.id), options.today)
    return counts
  })
}

function upsertAccount(db: Database, connectionId: string, a: BankAccount, position: number, now: string): void {
  db.run(`
    INSERT INTO accounts (id, connection_id, name, official_name, institution, mask, kind, subtype, balance, available, credit_limit, updated_at, position)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET name = excluded.name, official_name = excluded.official_name, institution = excluded.institution, mask = excluded.mask,
      kind = excluded.kind, subtype = excluded.subtype, balance = excluded.balance, available = excluded.available, credit_limit = excluded.credit_limit, updated_at = excluded.updated_at`,
  a.id, connectionId, a.name, a.officialName, a.institution, a.mask, a.kind, a.subtype, a.balance, a.available, a.creditLimit, now, position)
}

interface StoredTransaction {
  id: string; accountId: string; date: string; amount: number; pending: number; originalName: string; merchant: string
  primary: string | null; detailed: string | null; isSplit: number
}

function upsertTransaction(db: Database, t: BankTransaction, reviewedBefore: IsoDate | null): { id: string; outcome: 'added' | 'modified' | 'same' } {
  const find = (bankId: string): StoredTransaction | undefined => db.get<StoredTransaction>(`
    SELECT id, account_id AS accountId, date, amount, pending, original_name AS originalName, bank_merchant AS merchant,
      bank_primary AS "primary", bank_detailed AS detailed, is_split AS isSplit FROM transactions WHERE bank_id = ?`, bankId)
  // The posted transaction takes over the pending row, id and all, so every edit the owner made stays on it.
  const known = find(t.id)
  const stored = known ?? (t.replaces ? find(t.replaces) : undefined)
  if (!stored) {
    db.run(`
      INSERT INTO transactions (id, account_id, bank_id, date, amount, pending, original_name, bank_merchant, bank_primary, bank_detailed, reviewed)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    t.id, t.accountId, t.id, t.date, t.amount, Number(t.pending), t.originalName, t.merchant, t.primary, t.detailed, Number(reviewedBefore !== null && t.date < reviewedBefore))
    return { id: t.id, outcome: 'added' }
  }
  const same = known && stored.accountId === t.accountId && stored.date === t.date && stored.amount === t.amount && stored.pending === Number(t.pending)
    && stored.originalName === t.originalName && stored.merchant === t.merchant && stored.primary === t.primary && stored.detailed === t.detailed
  if (same) return { id: stored.id, outcome: 'same' }
  db.run(`
    UPDATE transactions SET bank_id = ?, account_id = ?, date = ?, amount = ?, pending = ?, original_name = ?, bank_merchant = ?, bank_primary = ?, bank_detailed = ?
    WHERE id = ?`, t.id, t.accountId, t.date, t.amount, Number(t.pending), t.originalName, t.merchant, t.primary, t.detailed, stored.id)
  if (stored.isSplit) followSplit(db, stored.id, t)
  return { id: stored.id, outcome: 'modified' }
}

/** Keeps the parts adding up when the bank changes the original, by moving the difference to the largest part. */
function followSplit(db: Database, parentId: string, t: BankTransaction): void {
  db.run('UPDATE transactions SET date = ?, pending = ?, account_id = ? WHERE split_parent_id = ?', t.date, Number(t.pending), t.accountId, parentId)
  const parts = db.all<{ id: string; amount: number }>('SELECT id, amount FROM transactions WHERE split_parent_id = ? ORDER BY ABS(amount) DESC, id', parentId)
  const difference = t.amount - parts.reduce((total, p) => total + p.amount, 0)
  if (difference === 0) return
  const adjusted = parts[0]!.amount + difference
  if (Math.sign(adjusted) === Math.sign(parts[0]!.amount)) db.run('UPDATE transactions SET amount = ? WHERE id = ?', adjusted, parts[0]!.id)
  else {
    db.run('DELETE FROM transactions WHERE split_parent_id = ?', parentId)
    db.run('UPDATE transactions SET is_split = 0 WHERE id = ?', parentId)
  }
}

function applyInvestments(db: Database, accounts: BankAccount[], data: BankInvestments): void {
  for (const s of data.securities) {
    db.run('INSERT INTO securities (id, ticker, name, asset_class) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET ticker = excluded.ticker, name = excluded.name, asset_class = excluded.asset_class',
      s.id, s.ticker, s.name, s.assetClass)
  }
  for (const p of data.prices) {
    db.run('INSERT INTO prices (security_id, date, price) VALUES (?, ?, ?) ON CONFLICT (security_id, date) DO UPDATE SET price = excluded.price', p.securityId, p.date, p.price)
  }
  for (const account of accounts.filter((a) => a.kind === 'investment')) {
    db.run('DELETE FROM holdings WHERE account_id = ?', account.id)
    const current = new Set(data.activity.map((a) => a.id))
    for (const { id } of db.all<{ id: string }>('SELECT id FROM activity WHERE account_id = ? AND date >= ?', account.id, data.activitySince)) {
      if (!current.has(id)) db.run('DELETE FROM activity WHERE id = ?', id)
    }
  }
  for (const h of data.holdings) {
    db.run('INSERT INTO holdings (account_id, security_id, quantity, price, value, cost_basis) VALUES (?, ?, ?, ?, ?, ?)', h.accountId, h.securityId, h.quantity, h.price, h.value, h.costBasis)
  }
  for (const a of data.activity) {
    db.run(`
      INSERT INTO activity (id, account_id, security_id, date, type, name, quantity, amount, is_split) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET account_id = excluded.account_id, security_id = excluded.security_id, date = excluded.date, type = excluded.type,
        name = excluded.name, quantity = excluded.quantity, amount = excluded.amount, is_split = excluded.is_split`, a.id, a.accountId, a.securityId, a.date, a.type, a.name, a.quantity, a.amount, Number(a.split ?? false))
  }
}

function applyLiabilities(db: Database, liabilities: BankLiability[], today: IsoDate): void {
  for (const l of liabilities) {
    db.run(`
      INSERT INTO liabilities (account_id, apr, minimum_payment, next_due_date, is_overdue, original_principal, ytd_interest) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (account_id) DO UPDATE SET apr = excluded.apr, minimum_payment = excluded.minimum_payment, next_due_date = excluded.next_due_date,
        is_overdue = excluded.is_overdue, original_principal = excluded.original_principal, ytd_interest = excluded.ytd_interest`,
    l.accountId, l.apr, l.minimumPayment, l.nextDueDate, Number(l.isOverdue), l.originalPrincipal, l.ytdInterest)
    if (l.ytdInterest !== null) {
      const thisYear = Number(today.slice(0, 4))
      const year = l.lastPaymentDate ? Math.min(Number(l.lastPaymentDate.slice(0, 4)), thisYear) : thisYear
      // Once a year is over its total can only be completed, not lowered by a counter that started again from zero.
      db.run(`INSERT INTO yearly_interest (account_id, year, amount) VALUES (?, ?, ?)
        ON CONFLICT (account_id, year) DO UPDATE SET amount = CASE WHEN year < ? THEN MAX(amount, excluded.amount) ELSE excluded.amount END`,
      l.accountId, year, l.ytdInterest, thisYear)
    }
  }
}
