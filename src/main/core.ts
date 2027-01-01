import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { APP_NAME } from '@shared/brand'
import { planSchema, type Plan } from '@shared/plan'
import type { Account, AccountKind, ApiHandlers, AppStatus, Category, Connection, DebtTerms, Goal, GoalDraft, IsoDate, Rule, RuleDraft } from '@shared/types'
import { getBudget, listCategories, setBudget } from './budgets'
import { matchingIds, reclassify, readRules } from './classify'
import { localToday } from './dates'
import { makeBackup, readBackup } from './backup'
import { Database, encryptInPlace } from './db'
import { DEMO_VERSION, demoPlan, refreshDemo } from './demo'
import { BACKUP_EXTENSION, type Desktop } from './desktop'
import { getCashFlow, getPlanSeed, getTaxFacts, listDebts, listUnseenLoans } from './insights'
import { getPortfolio } from './investments'
import { getNetWorth, takeSnapshots, weeklyTrends } from './networth'
import { Banks } from './plaid'
import { readKeysFile } from './plaid-keys'
import { addRecurring, listRecurring, refreshRecurring } from './recurring'
import { getReport, reportCsv } from './reports'
import { SettingsStore } from './settings'
import { addTransaction, assertCategory, deleteTransaction, listDeposits, listFilterChoices, listTransactions, splitTransaction, transactionsById, transactionsCsv, updateTransactions } from './transactions'
import { checkPassword, Vault } from './vault'

export interface CoreOptions {
  dataDir: string
  desktop: Desktop
  clock?: () => Date
  /** Tests answer Plaid's requests here. */
  fetch?: typeof fetch
  pollEvery?: number
  /** The data was closed behind its password, so the screen has to forget what it shows. */
  onLocked?: () => void
}
/** The handlers plus a way to let go of the files. */
export type Core = ApiHandlers & {
  close(): void
  /** Locks when there is a password and nothing is running. */
  lockIfIdle(): void
}

const TREND_WEEKS = 26
/** Everything the app writes about its owner, Plaid keys included. */
const OWN_FILE = /^(data\.key|settings\.(enc|json)|(live|sandbox|demo)\.db)/
const debtTerms = z.record(z.string(), z.object({ apr: z.number().min(0).max(10).optional(), minimum: z.number().int().min(0).optional() }))
const DEMO_ONLY = 'Banks connect to your own data, not to the demo. Switch to your own data first.'
const PNG_START = [0x89, 0x50, 0x4e, 0x47]
const EMPTY_REPORT = { connections: 0, added: 0, modified: 0, removed: 0, errors: [] }

export function createCore({ dataDir, desktop, clock = () => new Date(), fetch, pollEvery, onLocked }: CoreOptions): Core {
  const today = (): IsoDate => localToday(clock())
  const now = (): string => clock().toISOString()
  const vault = new Vault(dataDir, desktop)
  let settings!: SettingsStore
  const open = new Map<string, Database>()
  const oldKeysFile = join(dataDir, '.env')
  const banks = new Banks({ desktop, keys: () => settings.plaidKeys, today, now, fetch, pollEvery })

  /** Runs each time the key becomes readable. */
  function begin(): void {
    settings = new SettingsStore(dataDir, clock().getFullYear(), vault.key)
    const readable = settings.plaidKeys ? null : readKeysFile(oldKeysFile)
    if (readable) settings.setPlaidKeys(readable)
    for (const name of ['live', 'sandbox', 'demo']) {
      // Opening that file tries again and shows the reason.
      try { encryptInPlace(join(dataDir, `${name}.db`), vault.key) } catch { /* the readable file is still there */ }
    }
  }
  function closeFiles(): void {
    for (const database of open.values()) database.close()
    open.clear()
  }
  if (vault.state === 'open') begin()

  function fileName(): 'demo' | 'live' | 'sandbox' {
    const { profile, plaidKeys } = settings
    // Made-up banks get a file of their own, so they never mix with real accounts and their logins never meet the wrong keys.
    return profile === 'live' && plaidKeys?.environment === 'sandbox' ? 'sandbox' : profile
  }
  function db(): Database {
    const { profile } = settings
    const name = fileName()
    let database = open.get(name)
    if (!database) {
      const path = join(dataDir, `${name}.db`)
      database = new Database(path, vault.key)
      // A demo made by an older version of the generator is made again from scratch.
      if (profile === 'demo' && database.getMeta('demo_through') !== null && database.getMeta('demo_version') !== DEMO_VERSION) {
        database.close()
        for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true })
        database = new Database(path, vault.key)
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

  const status = (): AppStatus => ({ version: desktop.version, profile: settings.profile, plaid: { environment: settings.plaidKeys?.environment ?? null, readableFile: settings.plaidKeys && readKeysFile(oldKeysFile) ? oldKeysFile : null } })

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

  async function lock(): Promise<void> {
    if (!vault.hasPassword || vault.state !== 'open') return
    await banks.settle()
    closeFiles()
    vault.lock()
    onLocked?.()
  }
  const ownData = (): void => {
    if (settings.profile === 'demo') throw new Error('Backups are for your own data. Switch from the demo first.')
  }

  const always: Pick<ApiHandlers, 'getSecurity' | 'unlock' | 'startOver'> = {
    getSecurity: () => ({ state: vault.state, hasPassword: vault.hasPassword }),
    async unlock(password) {
      if (vault.state !== 'locked') return
      await vault.unlock(password)
      begin()
    },
    startOver() {
      if (vault.state === 'open') throw new Error('Your data opens fine, so there is nothing to start over from.')
      const aside = join(dataDir, `set-aside-${now().replace(/[:.]/g, '-')}`)
      mkdirSync(aside)
      for (const file of readdirSync(dataDir)) if (OWN_FILE.test(file)) renameSync(join(dataDir, file), join(aside, file))
      vault.load()
      begin()
    }
  }

  const handlers: Omit<ApiHandlers, keyof typeof always> = {
    lock,
    setPassword: ({ current, next }) => vault.setPassword(current, next),
    async createBackup({ password }) {
      ownData()
      checkPassword(password)
      const path = join(dataDir, `${fileName()}.db`)
      const contents = await makeBackup(db(), path, vault.key, settings.person, password, desktop)
      const saved = await desktop.saveFile(`${APP_NAME} backup ${today()}.${BACKUP_EXTENSION}`, contents)
      return saved === null ? { type: 'cancelled' } : { type: 'saved', path: saved }
    },
    async restoreBackup({ password }) {
      ownData()
      const file = await desktop.pickBackup()
      if (file === null) return { type: 'cancelled' }
      const path = join(dataDir, `${fileName()}.db`), incoming = `${path}.restoring`
      const { person } = await readBackup(Buffer.from(file), incoming, vault.key, password, desktop)
      await banks.settle()
      closeFiles()
      const previous = `${path}.before-restore`
      if (existsSync(path)) renameSync(path, previous)
      try {
        renameSync(incoming, path)
      } catch (error) {
        if (existsSync(previous)) renameSync(previous, path)
        throw error
      }
      settings.restorePerson(person)
      return { type: 'restored' }
    },
    async deleteEverything({ anyway }) {
      await banks.settle()
      const { profile } = settings
      settings.setProfile('live')
      const current = fileName()
      const left: string[] = []
      try {
        for (const { id, institution } of db().all<{ id: string; institution: string }>('SELECT id, institution FROM connections')) {
          try { await banks.remove(db(), id) } catch { left.push(institution) }
        }
        // The keys in use belong to the other kind of bank, so Plaid cannot be asked about these.
        const other = current === 'live' ? 'sandbox' : 'live'
        if (existsSync(join(dataDir, `${other}.db`))) {
          const database = new Database(join(dataDir, `${other}.db`), vault.key)
          try { left.push(...database.all<{ institution: string }>('SELECT institution FROM connections WHERE access_token IS NOT NULL').map((c) => c.institution)) } finally { database.close() }
        }
      } finally { settings.setProfile(profile) }
      if (left.length && !anyway) return { type: 'still connected', banks: left }
      closeFiles()
      for (const file of readdirSync(dataDir)) if (OWN_FILE.test(file) || file.startsWith('set-aside-') || file === '.env') rmSync(join(dataDir, file), { recursive: true, force: true })
      vault.load()
      begin()
      return { type: 'deleted' }
    },

    getStatus: status,
    setProfile(profile) {
      settings.setProfile(profile)
      db()
      return status()
    },
    getSettings: () => settings.get(),
    saveSettings: (patch) => settings.save(patch),

    async savePlaidKeys({ clientId, secret }) {
      if (typeof clientId !== 'string' || typeof secret !== 'string' || !clientId.trim() || !secret.trim()) throw new Error('Enter both the client ID and the secret.')
      const keys = await banks.identify(clientId.trim(), secret.trim())
      // Which file the banks are in depends on the keys, so nothing may still be writing to the old one.
      await banks.settle()
      settings.setPlaidKeys(keys)
      return status()
    },
    deleteReadableKeys() {
      if (!settings.plaidKeys) throw new Error('Save your keys in the app first.')
      rmSync(oldKeysFile, { force: true })
    },
    getConnectionsUsed: () => settings.profile === 'live' ? banks.used(db()) : null,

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
      const path = await desktop.saveFile(`${APP_NAME} transactions ${today()}.csv`, transactionsCsv(db(), filter))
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
    listUnseenLoans: () => listUnseenLoans(db(), today()),
    ignoreUnseenLoan: (type) => db().setMeta('loans_ignored', JSON.stringify([...new Set([...JSON.parse(db().getMeta('loans_ignored') ?? '[]') as string[], type])])),
    getDebtTerms: () => JSON.parse(db().getMeta('debt_terms') ?? '{}') as DebtTerms,
    saveDebtTerms: (terms) => db().setMeta('debt_terms', JSON.stringify(debtTerms.parse(terms))),
    getCashFlow: ({ from, to }) => getCashFlow(db(), from, to),
    getReport: (input) => getReport(db(), input, today()),
    async exportReport({ side, ...input }) {
      const path = await desktop.saveFile(`${APP_NAME} ${side === 'income' ? 'income' : 'spending'} ${input.span.from} to ${input.span.to}.csv`, reportCsv(getReport(db(), input, today()), side))
      return path === null ? { type: 'cancelled' } : { type: 'saved', path }
    },
    async saveChart({ png }) {
      if (!(png instanceof Uint8Array) || !PNG_START.every((byte, i) => png[i] === byte)) throw new Error('The chart could not be made into a picture.')
      const path = await desktop.saveFile(`${APP_NAME} chart ${today()}.png`, png)
      return path === null ? { type: 'cancelled' } : { type: 'saved', path }
    },
    listFilterChoices: () => listFilterChoices(db()),
    listDeposits: ({ from, to }) => listDeposits(db(), from, to),
    getTaxFacts: ({ year }) => getTaxFacts(db(), year),

    listPlans: () => db().all<{ body: string }>('SELECT body FROM plans ORDER BY position, id').map(({ body }) => planSchema.parse(JSON.parse(body))),
    savePlan(plan: Plan) {
      const parsed = planSchema.safeParse(plan)
      if (!parsed.success) throw new Error('This plan has a number that is out of range, so it was not saved.')
      db().run('INSERT INTO plans (id, position, body) VALUES (?, (SELECT COALESCE(MAX(position), -1) + 1 FROM plans), ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body', parsed.data.id, JSON.stringify(parsed.data))
    },
    deletePlan: (id) => { db().run('DELETE FROM plans WHERE id = ?', id) },
    getPlanSeed: () => getPlanSeed(db(), settings.get(), today())
  }
  const guarded = Object.fromEntries(Object.entries(handlers).map(([name, handler]) => [name, (...input: unknown[]) => {
    if (vault.state !== 'open') throw new Error(`${APP_NAME} is locked.`)
    return (handler as (...args: unknown[]) => unknown)(...input)
  }])) as typeof handlers

  return {
    ...always, ...guarded,
    lockIfIdle() { if (!banks.busy) void lock() },
    close() {
      banks.cancel()
      closeFiles()
    }
  }
}
