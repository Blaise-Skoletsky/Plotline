import { randomUUID } from 'node:crypto'
import type { AccountKind, ApiInput, Counted, IsoDate, Transaction, TransactionFilter, TransactionPage, TransactionPatch } from '@shared/types'
import { bankCategory, bankLabel } from './categories'
import { reclassify } from './classify'
import type { Database, SqlValue } from './db'
import { takeSnapshots } from './networth'
import { refreshRecurring } from './recurring'

interface Row extends Omit<Transaction, 'pending' | 'reviewed' | 'excluded' | 'tags' | 'manual' | 'bank'> {
  manual: number; pending: number; reviewed: number; excluded: number; tags: string
  accountKind: AccountKind; bankMerchant: string; bankPrimary: string | null; bankDetailed: string | null
}

const COLUMNS = `t.id, t.account_id AS accountId, COALESCE(a.user_name, a.name) AS accountName, t.date, t.merchant, t.original_name AS originalName, t.amount,
  t.category_id AS categoryId, t.category_source AS categorySource, t.notes, t.pending, t.reviewed, t.excluded, t.recurring_id AS recurringId, t.tags, t.split_parent_id AS splitParentId,
  t.bank_id IS NULL AND t.split_parent_id IS NULL AS manual, a.kind AS accountKind, t.bank_merchant AS bankMerchant, t.bank_primary AS bankPrimary, t.bank_detailed AS bankDetailed`
export const FROM = 'FROM transactions t JOIN accounts a ON a.id = t.account_id JOIN categories c ON c.id = t.category_id'

function toTransaction({ accountKind, bankMerchant, bankPrimary: primary, bankDetailed: detailed, ...row }: Row): Transaction {
  const { clue } = bankCategory({ merchant: bankMerchant, originalName: row.originalName, amount: row.amount, accountKind, primary, detailed })
  return {
    ...row, manual: row.manual === 1, pending: row.pending === 1, reviewed: row.reviewed === 1, excluded: row.excluded === 1, tags: JSON.parse(row.tags) as string[],
    bank: row.manual === 1 ? null : { label: bankLabel(primary, detailed), clue }
  }
}

const COUNTED: Record<Counted, string> = {
  income: "t.excluded = 0 AND c.kind = 'income'", expense: "t.excluded = 0 AND c.kind = 'expense'", transfer: "t.excluded = 0 AND c.kind = 'transfer'", excluded: 't.excluded = 1'
}

/**
 * A split original is left out and its parts are listed in its place. Accounts the owner hid are left out unless asked for by id.
 */
export function where(filter: TransactionFilter): { sql: string; params: SqlValue[] } {
  const parts = ['t.is_split = 0']
  const params: SqlValue[] = []
  const add = (sql: string, ...values: SqlValue[]): void => { parts.push(sql); params.push(...values) }
  const oneOf = (column: string, ids: string[]): void => add(`${column} IN (SELECT value FROM json_each(?))`, JSON.stringify(ids))

  if (filter.accountIds) oneOf('t.account_id', filter.accountIds)
  else add('a.hidden = 0')
  if (filter.categoryIds) oneOf('t.category_id', filter.categoryIds)
  if (filter.from) add('t.date >= ?', filter.from)
  if (filter.to) add('t.date <= ?', filter.to)
  if (filter.minAbs !== undefined) add('ABS(t.amount) >= ?', filter.minAbs)
  if (filter.maxAbs !== undefined) add('ABS(t.amount) <= ?', filter.maxAbs)
  if (filter.unreviewedOnly) add('t.reviewed = 0')
  if (filter.recurringId) add('t.recurring_id = ?', filter.recurringId)
  if (filter.merchants) oneOf('t.merchant', filter.merchants)
  if (filter.tags) add('EXISTS (SELECT 1 FROM json_each(t.tags) AS mine JOIN json_each(?) AS wanted ON wanted.value = mine.value)', JSON.stringify(filter.tags))
  if (filter.counted) parts.push(COUNTED[filter.counted])
  const search = filter.search?.trim()
  if (search) {
    const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`
    const amount = /^\$?[\d,]+(\.\d{1,2})?$/.test(search) ? Math.round(Number(search.replace(/[$,]/g, '')) * 100) : null
    const columns = ['t.merchant', 't.original_name', 't.notes', 't.tags', 'c.name']
    add(`(${columns.map((column) => `${column} LIKE ? ESCAPE '\\'`).join(' OR ')} OR ABS(t.amount) = ?)`, ...columns.map(() => like), amount)
  }
  return { sql: `WHERE ${parts.join(' AND ')}`, params }
}

export function listTransactions(db: Database, filter: TransactionFilter): TransactionPage {
  const { sql, params } = where(filter)
  const direction = (filter.descending ?? true) ? 'DESC' : 'ASC'
  const order = {
    date: `t.date ${direction}, t.pending ${direction}, t.id ${direction}`,
    amount: `t.amount ${direction}, t.date DESC, t.id`,
    merchant: `t.merchant COLLATE NOCASE ${direction}, t.date DESC, t.id`
  }[filter.sort ?? 'date']
  const rows = db.all<Row>(`SELECT ${COLUMNS} ${FROM} ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, filter.limit ?? -1, filter.offset ?? 0)
  // Transfers are not money in or out, unless the owner is looking at chosen categories.
  const summed = filter.counted ? '1' : filter.categoryIds ? 't.excluded = 0' : "(c.kind <> 'transfer' AND t.excluded = 0)"
  const totals = db.get<{ total: number; sumIn: number; sumOut: number }>(`
    SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN t.amount > 0 AND ${summed} THEN t.amount END), 0) AS sumIn,
      COALESCE(SUM(CASE WHEN t.amount < 0 AND ${summed} THEN t.amount END), 0) AS sumOut ${FROM} ${sql}`, ...params)!
  return { rows: rows.map(toTransaction), ...totals }
}

/** A transfer that left another account of the owner's for the same amount within these days is the other half of the deposit. */
const PAIR_DAYS = 5

export function listDeposits(db: Database, from: IsoDate, to: IsoDate): Transaction[] {
  const { sql, params } = where({ from, to, categoryIds: ['transfer'], counted: 'transfer' })
  return db.all<Row>(`SELECT ${COLUMNS} ${FROM} ${sql} AND t.amount > 0 AND a.kind = 'cash' AND t.category_source = 'plaid'
    AND NOT EXISTS (
      SELECT 1 FROM transactions o JOIN categories k ON k.id = o.category_id
      WHERE o.date BETWEEN date(t.date, '-${PAIR_DAYS} days') AND date(t.date, '+${PAIR_DAYS} days') AND o.amount = -t.amount AND o.account_id <> t.account_id AND o.is_split = 0 AND k.kind = 'transfer')
    ORDER BY t.date DESC, t.id`, ...params).map(toTransaction)
}

export function listFilterChoices(db: Database): { merchants: string[]; tags: string[] } {
  const names = (sql: string): string[] => db.all<{ name: string }>(sql).map((r) => r.name)
  return {
    merchants: names('SELECT DISTINCT merchant AS name FROM transactions WHERE is_split = 0 ORDER BY merchant COLLATE NOCASE, merchant'),
    tags: names('SELECT DISTINCT j.value AS name FROM transactions t, json_each(t.tags) j WHERE t.is_split = 0 ORDER BY name COLLATE NOCASE, name')
  }
}

export function transactionsById(db: Database, ids: string[]): Transaction[] {
  return ids.map((id) => toTransaction(db.get<Row>(`SELECT ${COLUMNS} ${FROM} WHERE t.id = ?`, id)!))
}

export function updateTransactions(db: Database, ids: string[], patch: TransactionPatch, today: string): void {
  const merchant = patch.merchant?.trim()
  if (merchant === '') throw new Error('The merchant name cannot be empty.')
  if (patch.categoryId !== undefined) assertCategory(db, patch.categoryId)
  const sets: string[] = []
  const params: SqlValue[] = []
  const set = (column: string, value: SqlValue): void => { sets.push(`${column} = ?`); params.push(value) }
  if (patch.categoryId !== undefined) set('user_category', patch.categoryId)
  if (merchant !== undefined) set('user_merchant', merchant)
  if (patch.excluded !== undefined) set('user_excluded', Number(patch.excluded))
  if (patch.tags !== undefined) set('user_tags', JSON.stringify([...new Set(patch.tags.map((t) => t.trim()).filter(Boolean))]))
  if (patch.notes !== undefined) set('notes', patch.notes)
  if (patch.reviewed !== undefined) set('reviewed', Number(patch.reviewed))
  if (sets.length === 0) return
  db.transaction(() => {
    for (const id of ids) db.run(`UPDATE transactions SET ${sets.join(', ')} WHERE id = ?`, ...params, id)
    if (reclassify(db, ids) > 0) refreshRecurring(db, today)
  })
}

export function assertCategory(db: Database, id: string): void {
  if (!db.get('SELECT 1 FROM categories WHERE id = ?', id)) throw new Error('That category no longer exists.')
}

export function addTransaction(db: Database, input: ApiInput<'addTransaction'>[0], today: string): void {
  const merchant = input.merchant.trim()
  if (!merchant) throw new Error('Type a merchant name.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || input.date > today) throw new Error('Pick a date that is today or earlier.')
  if (!Number.isInteger(input.amount) || input.amount === 0) throw new Error('Type an amount other than zero.')
  assertCategory(db, input.categoryId)
  const account = db.get<{ manual: number }>('SELECT connection_id IS NULL AS manual FROM accounts WHERE id = ?', input.accountId)
  if (!account) throw new Error('That account no longer exists.')
  const id = randomUUID()
  db.transaction(() => {
    db.run(`INSERT INTO transactions (id, account_id, date, amount, original_name, bank_merchant, user_category, reviewed) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
      id, input.accountId, input.date, input.amount, merchant, merchant, input.categoryId)
    if (account.manual) {
      moveBalance(db, input.accountId, input.date, input.amount)
      takeSnapshots(db, [input.accountId], today)
    }
    reclassify(db, [id])
    refreshRecurring(db, today)
  })
}

/** Changes a hand-kept account's balance, and the balances noted since that date, which did not know about it. */
function moveBalance(db: Database, accountId: string, since: string, amount: number): void {
  db.run('UPDATE accounts SET balance = balance + ? WHERE id = ?', amount, accountId)
  db.run('UPDATE snapshots SET balance = balance + ? WHERE account_id = ? AND date >= ?', amount, accountId, since)
}

export function deleteTransaction(db: Database, id: string, today: string): void {
  const row = db.get<{ accountId: string; date: string; amount: number; byHand: number; manualAccount: number }>(`
    SELECT t.account_id AS accountId, t.date, t.amount, t.bank_id IS NULL AND t.split_parent_id IS NULL AS byHand, a.connection_id IS NULL AS manualAccount
    FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.id = ?`, id)
  if (!row) return
  if (!row.byHand) throw new Error('Only transactions you added yourself can be deleted. You can hide this one from budgets instead.')
  db.transaction(() => {
    db.run('DELETE FROM transactions WHERE id = ?', id)
    if (row.manualAccount) moveBalance(db, row.accountId, row.date, -row.amount)
    refreshRecurring(db, today)
  })
}

export function splitTransaction(db: Database, id: string, parts: { amount: number; categoryId: string }[], today: string): void {
  const row = db.get<{ parentId: string | null }>('SELECT split_parent_id AS parentId FROM transactions WHERE id = ?', id)
  if (!row) throw new Error('That transaction no longer exists.')
  // Asked about a part, change the split it belongs to.
  const originalId = row.parentId ?? id
  const { amount } = db.get<{ amount: number }>('SELECT amount FROM transactions WHERE id = ?', originalId)!
  if (parts.length === 1) throw new Error('A split needs at least two parts.')
  if (parts.length && parts.reduce((sum, p) => sum + p.amount, 0) !== amount) throw new Error('The parts must add up to the original amount.')
  if (parts.some((p) => !Number.isInteger(p.amount) || p.amount === 0)) throw new Error('Each part needs an amount.')
  for (const part of parts) assertCategory(db, part.categoryId)
  db.transaction(() => {
    const before = db.all<{ categoryId: string; merchant: string | null; excluded: number | null; tags: string | null; notes: string; reviewed: number }>(`
      SELECT category_id AS categoryId, user_merchant AS merchant, user_excluded AS excluded, user_tags AS tags, notes, reviewed
      FROM transactions WHERE split_parent_id = ? ORDER BY id`, originalId)
    db.run('DELETE FROM transactions WHERE split_parent_id = ?', originalId)
    db.run('UPDATE transactions SET is_split = ? WHERE id = ?', Number(parts.length > 0), originalId)
    const ids = parts.map((_, index) => `${originalId}:${index + 1}`)
    parts.forEach((part, index) => db.run(`
      INSERT INTO transactions (id, account_id, date, amount, pending, original_name, bank_merchant, bank_primary, bank_detailed, user_category, user_merchant, user_excluded, user_tags, notes, reviewed, split_parent_id)
      SELECT ?, account_id, date, ?, pending, original_name, bank_merchant, bank_primary, bank_detailed, ?, user_merchant, user_excluded, user_tags, notes, reviewed, id
      FROM transactions WHERE id = ?`, ids[index]!, part.amount, part.categoryId, originalId))
    // A part that keeps its category is the same part with a new amount, so it keeps what the owner set on it.
    parts.forEach((part, index) => {
      const match = before.findIndex((b) => b.categoryId === part.categoryId)
      if (match < 0) return
      const [kept] = before.splice(match, 1)
      db.run('UPDATE transactions SET user_merchant = ?, user_excluded = ?, user_tags = ?, notes = ?, reviewed = ? WHERE id = ?',
        kept!.merchant, kept!.excluded, kept!.tags, kept!.notes, kept!.reviewed, ids[index]!)
    })
    reclassify(db, ids)
    refreshRecurring(db, today)
  })
}

/** A leading = + - @ or control character would run as a formula in a spreadsheet, so those cells get a quote mark first. */
export function csvText(value: string): string {
  const safe = /^\s*[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

/** The byte order mark makes Excel read accents and emoji correctly. */
export const csvFile = (lines: string[]): string => `\uFEFF${lines.join('\r\n')}\r\n`

export function transactionsCsv(db: Database, filter: TransactionFilter): string {
  const names = new Map(db.all<{ id: string; name: string }>('SELECT id, name FROM categories').map((c) => [c.id, c.name]))
  const { rows } = listTransactions(db, { ...filter, limit: undefined, offset: undefined })
  const lines = rows.map((t) => [
    t.date, csvText(t.merchant), csvText(names.get(t.categoryId) ?? ''), csvText(t.accountName), (t.amount / 100).toFixed(2),
    csvText(t.originalName), csvText(t.notes), csvText(t.tags.join(', ')), t.pending ? 'Pending' : 'Posted'
  ].join(','))
  return csvFile(['Date,Merchant,Category,Account,Amount,Original text,Notes,Tags,Status', ...lines])
}
