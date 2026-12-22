import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { APP_NAME } from '@shared/brand'
import { planSchema, type Plan } from '@shared/plan'
import type { Account, AccountKind, ApiHandlers, AppStatus, Category, Connection, Goal, GoalDraft, IsoDate, Profile, Rule, RuleDraft } from '@shared/types'
import { getBudget, listCategories, setBudget } from './budgets'
import { matchingIds, reclassify, readRules } from './classify'
import { localToday } from './dates'
import { Database } from './db'
import { DEMO_VERSION, demoPlan, refreshDemo } from './demo'
import type { Desktop } from './desktop'
import { getCashFlow, getPlanSeed, getTaxFacts, listDebts } from './insights'
import { getPortfolio } from './investments'
import { getNetWorth, takeSnapshots, weeklyTrends } from './networth'
import { Banks } from './plaid'
import { addRecurring, listRecurring, refreshRecurring } from './recurring'
import { SettingsStore } from './settings'
import { addTransaction, assertCategory, deleteTransaction, listTransactions, splitTransaction, transactionsById, transactionsCsv, updateTransactions } from './transactions'

export interface CoreOptions {
  dataDir: string
  desktop: Desktop
  clock?: () => Date
  /** Tests answer Plaid's requests here. */
  fetch?: typeof fetch
  pollEvery?: number
}
/** The handlers plus a way to let go of the files. */
export type Core = ApiHandlers & { close(): void }

const TREND_WEEKS = 26
const DEMO_ONLY = 'Banks connect to your own data, not to the demo. Switch to your own data first.'
const EMPTY_REPORT = { connections: 0, added: 0, modified: 0, removed: 0, errors: [] }

export function createCore({ dataDir, desktop, clock = () => new Date(), fetch, pollEvery }: CoreOptions): Core {
  const today = (): IsoDate => localToday(clock())
  const now = (): string => clock().toISOString()
  const settings = new SettingsStore(dataDir, clock().getFullYear())
  const open = new Map<string, Database>()
  const banks = new Banks({ desktop, today, now, fetch, pollEvery })

  function db(): Database {
    const { profile } = settings
    const plaid = banks.status()
    // Made-up banks get a file of their own, so they never mix with real accounts and their logins never meet the wrong keys.
    const name = profile === 'live' && plaid.configured && plaid.environment === 'sandbox' ? 'sandbox' : profile
    let database = open.get(name)
    if (!database) {
      const path = join(dataDir, `${name}.db`)
      database = new Database(path)
      // A demo made by an older version of the generator is made again from scratch.
      if (profile === 'demo' && database.getMeta('demo_through') !== null && database.getMeta('demo_version') !== DEMO_VERSION) {
        database.close()
        for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true })
        database = new Database(path)
      }
      open.set(name, database)
      if (profile === 'demo') openDemo(database)
      // Subscriptions can stop just by time passing.
      refreshRecurring(database, today())
    }
    return database
  }

  function openDemo(database: Database): void {
    const isNew = database.getMeta('demo_through') === null
    refreshDemo(database, today(), now())
    if (!isNew) return
    const plan = demoPlan(getPlanSeed(database, settings.get(), today()), today())
    database.run('INSERT INTO plans (id, position, body) VALUES (?, 0, ?)', plan.id, JSON.stringify(plan))
  }

  const status = (): AppStatus => ({ profile: settings.profile, plaid: banks.status() })

  function manualAccount(id: string): void {
    const account = db().get<{ connectionId: string | null }>('SELECT connection_id AS connectionId FROM accounts WHERE id = ?', id)
    if (!account) throw new Error('That account no longer exists.')
    if (account.connectionId !== null) throw new Error('This account comes from a bank, so its balance updates by itself.')
  }
  /** Debts are stored as negative however the owner types them. */
  const signed = (kind: AccountKind, balance: number): number => {
    if (!Number.isInteger(balance)) throw new Error('Type a balance in dollars and cents.')
    return kind === 'credit' || kind === 'loan' ? -Math.abs(balance) : balance
  }

  function checkRule(draft: RuleDraft): void {
    if (draft.conditions.length === 0) throw new Error('Add at least one condition.')
    if (draft.conditions.some((c) => c.field === 'merchant' && !c.value.trim())) throw new Error('Type the merchant text to look for.')
    if (draft.actions.length === 0) throw new Error('Choose what the rule should do.')
    for (const action of draft.actions) {
      if (action.type === 'category') assertCategory(db(), action.categoryId)
      if (action.type === 'rename' && !action.merchant.trim()) throw new Error('Type the new merchant name.')
      if (action.type === 'tag' && !action.tag.trim()) throw new Error('Type a tag.')
    }
  }
  /** Rules are applied by working everything out again, so removing or moving one also undoes what it did. */
  function applyRules(): number {
    const changed = reclassify(db())
    if (changed) refreshRecurring(db(), today())
    return changed
  }

  return {
    getStatus: status,
    setProfile(profile) {
      settings.setProfile(profile)
      db()
      return status()
    },
    getSettings: () => settings.get(),
    saveSettings: (patch) => settings.save(patch),

    listConnections: () => db().all<{ id: string; institution: string; status: string; error: string | null; lastSyncedAt: string | null; accountCount: number }>(`
      SELECT c.id, c.institution, c.status, c.error, c.last_synced_at AS lastSyncedAt, (SELECT COUNT(*) FROM accounts a WHERE a.connection_id = c.id) AS accountCount
      FROM connections c ORDER BY c.created_at, c.institution`)
      .map(({ status: state, error, ...c }): Connection => ({
        ...c, status: state === 'ok' ? { type: 'ok' } : state === 'needs_login' ? { type: 'needs_login' } : { type: 'error', message: error ?? 'Something went wrong with this bank.' }
      })),
    connectBank(connectionId) {
      if (settings.profile === 'demo') throw new Error(DEMO_ONLY)
      return banks.connect(db(), connectionId)
    },
    cancelConnect: () => banks.cancel(),
    connectSandboxBank() {
      if (settings.profile === 'demo') throw new Error(DEMO_ONLY)
      return banks.connectSandbox(db())
    },
    removeConnection: (id) => banks.remove(db(), id),
    async sync() {
      if (settings.profile === 'live') return banks.sync(db())
      const database = db()
      const counts = refreshDemo(database, today(), now())
      database.run('UPDATE connections SET last_synced_at = ?', now())
      return { ...EMPTY_REPORT, ...counts, connections: database.get<{ n: number }>('SELECT COUNT(*) AS n FROM connections')!.n }
    },

    listAccounts() {
      const trends = weeklyTrends(db(), today(), TREND_WEEKS)
      return db().all<Omit<Account, 'hidden' | 'source' | 'trend'> & { hidden: number; connectionId: string | null }>(`
        SELECT a.id, COALESCE(a.user_name, a.name) AS name, a.official_name AS officialName, a.institution, a.mask, a.kind, a.subtype, a.balance, a.available,
          a.credit_limit AS creditLimit, a.hidden, a.connection_id AS connectionId, a.updated_at AS updatedAt
        FROM accounts a LEFT JOIN connections c ON c.id = a.connection_id ORDER BY c.created_at IS NULL, c.created_at, c.rowid, a.position`)
        .map(({ connectionId, hidden, ...a }): Account => ({
          ...a, hidden: hidden === 1, source: connectionId === null ? { type: 'manual' } : { type: 'plaid', connectionId }, trend: trends.get(a.id)!
        }))
    },
    updateAccount({ id, name, hidden }) {
      // An empty name goes back to the bank's own.
      if (name !== undefined) db().run('UPDATE accounts SET user_name = ? WHERE id = ?', name.trim() || null, id)
      if (hidden !== undefined) {
        db().run('UPDATE accounts SET hidden = ? WHERE id = ?', Number(hidden), id)
        refreshRecurring(db(), today())
      }
    },
    addManualAccount({ name, kind, subtype, balance }) {
      if (!name.trim()) throw new Error('Type a name for the account.')
      const id = randomUUID()
      db().transaction(() => {
        db().run('INSERT INTO accounts (id, name, kind, subtype, balance, updated_at, position) VALUES (?, ?, ?, ?, ?, ?, 100)', id, name.trim(), kind, subtype, signed(kind, balance), now())
        takeSnapshots(db(), [id], today())
      })
    },
    setManualBalance({ id, balance }) {
      manualAccount(id)
      db().transaction(() => {
        const { kind } = db().get<{ kind: AccountKind }>('SELECT kind FROM accounts WHERE id = ?', id)!
        db().run('UPDATE accounts SET balance = ?, updated_at = ? WHERE id = ?', signed(kind, balance), now(), id)
        takeSnapshots(db(), [id], today())
      })
    },
    deleteManualAccount(id) {
      manualAccount(id)
      db().run('DELETE FROM accounts WHERE id = ?', id)
      refreshRecurring(db(), today())
    },
    getNetWorth: ({ from }) => getNetWorth(db(), from, today()),

    listTransactions: (filter) => listTransactions(db(), filter),
    updateTransactions: ({ ids, patch }) => updateTransactions(db(), ids, patch, today()),
    addTransaction: (input) => addTransaction(db(), input, today()),
    deleteTransaction: (id) => deleteTransaction(db(), id, today()),
    splitTransaction: ({ id, parts }) => splitTransaction(db(), id, parts, today()),
    async exportTransactions(filter) {
      const path = await desktop.saveTextFile(`${APP_NAME} transactions ${today()}.csv`, transactionsCsv(db(), filter))
      return path === null ? { type: 'cancelled' } : { type: 'saved', path }
    },

    listCategories: () => listCategories(db()),
    saveCategory({ id, name, group, kind, emoji }) {
      if (!name.trim()) throw new Error('Type a name for the category.')
      const known = id === undefined ? undefined : listCategories(db()).find((c) => c.id === id)
      if (id !== undefined && !known) throw new Error('That category no longer exists.')
      if (known?.builtin && known.kind !== kind) throw new Error('A built-in category cannot change between income, spending and transfer.')
      const saved: Category = { id: id ?? randomUUID(), name: name.trim(), group: group.trim() || 'Other', kind, emoji: emoji.trim() || '🏷️', builtin: known?.builtin ?? false }
      db().run(`INSERT INTO categories (id, name, category_group, kind, emoji, builtin, position) VALUES (?, ?, ?, ?, ?, 0, (SELECT COALESCE(MAX(position), 0) + 1 FROM categories))
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, category_group = excluded.category_group, kind = excluded.kind, emoji = excluded.emoji`, saved.id, saved.name, saved.group, saved.kind, saved.emoji)
      if (known) refreshRecurring(db(), today())
      return saved
    },
    deleteCategory({ id, moveTo }) {
      const category = listCategories(db()).find((c) => c.id === id)
      if (!category) return
      if (category.builtin) throw new Error('Built-in categories cannot be deleted. Bank transactions are sorted into them.')
      if (moveTo === id) throw new Error('Pick a different category to move the transactions to.')
      assertCategory(db(), moveTo)
      db().transaction(() => {
        db().run('UPDATE transactions SET user_category = ? WHERE user_category = ?', moveTo, id)
        for (const rule of readRules(db())) {
          const actions = rule.actions.map((a) => a.type === 'category' && a.categoryId === id ? { ...a, categoryId: moveTo } : a)
          db().run('UPDATE rules SET actions = ? WHERE id = ?', JSON.stringify(actions), rule.id)
        }
        reclassify(db())
        db().run('DELETE FROM categories WHERE id = ?', id)
        refreshRecurring(db(), today())
      })
    },

    listRules: () => readRules(db()),
    saveRule(draft) {
      checkRule(draft)
      return db().transaction(() => {
        // A new rule goes first, or an older one that matches the same transactions would hide it.
        if (!readRules(db()).some((r) => r.id === draft.id)) db().run('UPDATE rules SET priority = priority + 1')
        db().run(`INSERT INTO rules (id, priority, conditions, actions) VALUES (?, 0, ?, ?)
          ON CONFLICT (id) DO UPDATE SET conditions = excluded.conditions, actions = excluded.actions`, draft.id ?? randomUUID(), JSON.stringify(draft.conditions), JSON.stringify(draft.actions))
        return { changed: applyRules() }
      })
    },
    previewRule(draft) {
      const ids = matchingIds(db(), draft)
      return { matches: ids.length, sample: transactionsById(db(), ids.slice(0, 10)) }
    },
    deleteRule(id) {
      db().transaction(() => { db().run('DELETE FROM rules WHERE id = ?', id); applyRules() })
    },
    reorderRules(ids) {
      db().transaction(() => {
        const rest = readRules(db()).map((r: Rule) => r.id).filter((id) => !ids.includes(id))
        ;[...ids, ...rest].forEach((id, priority) => db().run('UPDATE rules SET priority = ? WHERE id = ?', priority, id))
        applyRules()
      })
    },

    listRecurring: () => listRecurring(db()),
    addRecurring: ({ transactionId, cadence }) => addRecurring(db(), transactionId, cadence, today()),
    updateRecurring({ id, status: choice, cadence }) {
      db().transaction(() => {
        db().run('INSERT INTO recurring_choices (id, status, cadence) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET status = COALESCE(excluded.status, status), cadence = COALESCE(excluded.cadence, cadence)',
          id, choice ?? null, cadence ?? null)
        if (cadence) refreshRecurring(db(), today())
      })
    },

    getBudget: ({ period, start }) => getBudget(db(), period, start, today()),
    setBudget: (input) => setBudget(db(), input, today()),

    listGoals: () => db().all<{ body: string }>('SELECT body FROM goals ORDER BY position, id').map(({ body }): Goal => {
      const goal = JSON.parse(body) as GoalDraft & { id: string }
      const saved = goal.funding.type === 'manual' ? goal.funding.saved
        : db().get<{ total: number }>('SELECT COALESCE(SUM(balance), 0) AS total FROM accounts WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(goal.funding.accountIds))!.total
      return { ...goal, saved }
    }),
    saveGoal(draft) {
      if (!draft.name.trim()) throw new Error('Type a name for the goal.')
      if (!(draft.target > 0)) throw new Error('The target must be more than zero.')
      const { name, emoji, target, targetDate, monthlyContribution, funding } = draft
      const id = draft.id ?? randomUUID()
      db().run('INSERT INTO goals (id, position, body) VALUES (?, (SELECT COALESCE(MAX(position), -1) + 1 FROM goals), ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body',
        id, JSON.stringify({ id, name: name.trim(), emoji, target, targetDate, monthlyContribution, funding }))
    },
    deleteGoal: (id) => { db().run('DELETE FROM goals WHERE id = ?', id) },

    getPortfolio: () => getPortfolio(db(), today()),
    listDebts: () => listDebts(db()),
    getCashFlow: ({ from, to }) => getCashFlow(db(), from, to),
    getTaxFacts: ({ year }) => getTaxFacts(db(), year),

    listPlans: () => db().all<{ body: string }>('SELECT body FROM plans ORDER BY position, id').map(({ body }) => planSchema.parse(JSON.parse(body))),
    savePlan(plan: Plan) {
      const parsed = planSchema.safeParse(plan)
      if (!parsed.success) throw new Error('This plan has a number that is out of range, so it was not saved.')
      db().run('INSERT INTO plans (id, position, body) VALUES (?, (SELECT COALESCE(MAX(position), -1) + 1 FROM plans), ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body', parsed.data.id, JSON.stringify(parsed.data))
    },
    deletePlan: (id) => { db().run('DELETE FROM plans WHERE id = ?', id) },
    getPlanSeed: () => getPlanSeed(db(), settings.get(), today()),

    close() {
      banks.cancel()
      for (const database of open.values()) database.close()
      open.clear()
    }
  }
}
