import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { PlaidClient, PlaidError, type Plaid } from 'plaid'
import { APP_NAME } from '@shared/brand'
import type { IsoDate, SyncReport } from '@shared/types'
import { applyBankBatch, type BankBatch } from './bank'
import { addDays } from './dates'
import type { Database } from './db'
import type { Desktop } from './desktop'
import type { PlaidKeys } from './plaid-keys'
import { toAccount, toInvestments, toLiabilities, toTransaction } from './plaid-map'
import { refreshRecurring } from './recurring'

export interface BanksOptions {
  desktop: Desktop
  keys: () => PlaidKeys | null
  today: () => IsoDate
  now: () => string
  /** Tests answer Plaid's requests here. */
  fetch?: typeof fetch
  /** Milliseconds between questions to Plaid while it is not ready. */
  pollEvery?: number
}
type Connected = { type: 'connected'; institution: string }
type NotConnected = { type: 'cancelled' } | { type: 'duplicate'; institution: string }

/** How many banks Plaid's free Trial plan allows, counting ones that were removed since. */
const TRIAL_LIMIT = 10

const HISTORY_DAYS = 730
// Plaid keeps an unsent sign-in page open for 30 minutes, so wait that long.
const LINK_LIMIT_MS = 30 * 60_000
const READY_LIMIT_MS = 90_000
const MAX_RESTARTS = 5
/** Empty answers in a row before a first import is over. Plaid can say the history is complete a few seconds before it is. */
const QUIET_ANSWERS = 3
const SANDBOX_BANK = 'ins_109508'

/** Plaid's code plus a message that is safe and useful to show. The SDK's own errors never leave this file, since they can carry request details. */
class BankError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

const NEEDS_LOGIN = new Set(['ITEM_LOGIN_REQUIRED', 'PENDING_EXPIRATION', 'PENDING_DISCONNECT', 'INVALID_CREDENTIALS', 'INVALID_MFA', 'INVALID_UPDATED_USERNAME', 'ITEM_LOCKED', 'USER_SETUP_REQUIRED', 'MFA_NOT_SUPPORTED', 'INSUFFICIENT_CREDENTIALS'])
const ALREADY_GONE = new Set(['ITEM_NOT_FOUND', 'INVALID_ACCESS_TOKEN', 'USER_PERMISSION_REVOKED'])
/** This bank or these accounts simply do not have the product. */
const NOT_OFFERED = new Set(['PRODUCTS_NOT_SUPPORTED', 'PRODUCT_NOT_ENABLED', 'NO_INVESTMENT_ACCOUNTS', 'NO_INVESTMENT_AUTH_ACCOUNTS', 'NO_LIABILITY_ACCOUNTS', 'NO_ACCOUNTS', 'ADDITIONAL_CONSENT_REQUIRED', 'ACCESS_NOT_GRANTED', 'INVALID_PRODUCT', 'UNAUTHORIZED_ROUTE_ACCESS'])
const WRONG_KEYS = new Set(['INVALID_API_KEYS', 'INVALID_FIELD'])
const USED = 'plaid_connections_used'
const MESSAGES: Record<string, string> = {
  INVALID_API_KEYS: 'Plaid did not accept your keys. Enter them again in Settings.',
  INSTITUTION_DOWN: 'This bank is not answering right now. Try again later.',
  INSTITUTION_NOT_RESPONDING: 'This bank is not answering right now. Try again later.',
  INSTITUTION_NOT_AVAILABLE: 'This bank is not available right now. Try again later.',
  PRODUCT_NOT_READY: 'This bank is still preparing its data. Sync again in a few minutes.',
  RATE_LIMIT: 'Too many requests to Plaid. Wait a minute and try again.'
}

function toBankError(error: unknown): BankError {
  if (error instanceof BankError) return error
  const body = error instanceof PlaidError ? error.body as { error_code?: unknown; display_message?: unknown } | undefined : undefined
  if (typeof body?.error_code === 'string') {
    const code = body.error_code
    if (NEEDS_LOGIN.has(code)) return new BankError(code, 'This bank needs you to sign in again.')
    return new BankError(code, MESSAGES[code] ?? (typeof body.display_message === 'string' && body.display_message ? body.display_message : `Plaid could not finish this (${code}).`))
  }
  return new BankError('NETWORK', 'Could not reach Plaid. Check the internet connection and try again.')
}

interface StoredConnection { id: string; institution: string; accessToken: Uint8Array; cursor: string | null; createdAt: string; lastSyncedAt: string | null }

export class Banks {
  readonly #options: BanksOptions
  readonly #pollEvery: number
  readonly #syncing = new Map<string, Promise<ConnectionResult>>()
  readonly #reports = new Map<Database, Promise<SyncReport>>()
  readonly #work = new Set<Promise<unknown>>()
  #link: AbortController | null = null

  constructor(options: BanksOptions) {
    this.#options = options
    this.#pollEvery = options.pollEvery ?? 3000
  }

  /** Asks Plaid for the name of one bank, which costs nothing and uses no connection. A secret only works in its own environment, so that is how to tell which one it is for. */
  async identify(clientId: string, secret: string): Promise<PlaidKeys> {
    for (const environment of ['production', 'sandbox'] as const) {
      const keys: PlaidKeys = { clientId, secret, environment }
      try {
        await this.#ask(() => this.#client(keys).institutions.get({ count: 1, offset: 0, country_codes: ['US'] }))
        return keys
      } catch (error) {
        if (!WRONG_KEYS.has((error as BankError).code)) throw error
      }
    }
    throw new Error('Plaid did not accept these keys. Copy the client ID and the secret again, and check that both come from the same Plaid account.')
  }

  /** Connections these keys have used here. A bank removed since still counts, because Plaid never gives one back. */
  used(db: Database): { used: number; limit: number } | null {
    const keys = this.#options.keys()
    if (keys?.environment !== 'production') return null
    const known = db.getMeta(USED) ?? String(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM connections')!.n)
    return { used: Number(known), limit: TRIAL_LIMIT }
  }
  #countOne(db: Database): void {
    const count = this.used(db)
    if (count) db.setMeta(USED, String(count.used + 1))
  }

  #keys(): PlaidKeys {
    const keys = this.#options.keys()
    if (!keys) throw new Error('Add your Plaid keys in Settings first.')
    return keys
  }
  #client(keys = this.#keys()): PlaidClient {
    return new PlaidClient({
      clientId: keys.clientId, secret: keys.secret, environment: `https://${keys.environment}.plaid.com`,
      timeoutInSeconds: 150, maxRetries: 2, logging: { silent: true }, ...(this.#options.fetch ? { fetch: this.#options.fetch } : {})
    })
  }
  async #ask<T>(request: () => PromiseLike<T>): Promise<T> {
    try {
      return await request()
    } catch (error) {
      throw toBankError(error)
    }
  }
  /** Asks again for a while when Plaid is still gathering the data. */
  async #askPatiently<T>(request: () => PromiseLike<T>): Promise<T> {
    const deadline = Date.now() + READY_LIMIT_MS
    for (;;) {
      try {
        return await this.#ask(request)
      } catch (error) {
        if (!(error instanceof BankError) || error.code !== 'PRODUCT_NOT_READY' || Date.now() + this.#pollEvery > deadline) throw error
        await sleep(this.#pollEvery)
      }
    }
  }

  /** True while anything here may still write to a database. */
  get busy(): boolean { return this.#work.size > 0 }
  /** Ends a waiting sign-in and lets everything else finish, so the files can be closed. */
  async settle(): Promise<void> {
    this.cancel()
    while (this.busy) await Promise.allSettled(this.#work)
  }
  #track<T>(work: Promise<T>): Promise<T> {
    this.#work.add(work)
    const done = (): void => { this.#work.delete(work) }
    work.then(done, done)
    return work
  }

  /** Stops waiting for the owner to finish in the browser. */
  cancel(): void {
    this.#link?.abort()
    this.#link = null
  }

  /** With a connection id, the owner signs in again to that bank. Without one, they add a new bank. */
  connect(db: Database, connectionId?: string): Promise<Connected | NotConnected> {
    return this.#track(this.#connect(db, connectionId))
  }
  async #connect(db: Database, connectionId?: string): Promise<Connected | NotConnected> {
    const client = this.#client()
    // Finds out now, not after the owner has typed their password, that the login cannot be stored.
    this.#options.desktop.encrypt('check')
    const repairing = connectionId === undefined ? undefined : this.#stored(db, connectionId)
    if (connectionId !== undefined && !repairing) throw new Error('That bank is no longer connected.')
    this.cancel()
    const attempt = new AbortController()
    this.#link = attempt

    const link = await this.#ask(() => client.link.createToken({
      client_name: APP_NAME, language: 'en', country_codes: ['US'], user: { client_user_id: this.#ownerId(db) }, hosted_link: {},
      ...(repairing ? { access_token: this.#options.desktop.decrypt(repairing.accessToken) } : {
        products: ['transactions'], optional_products: ['investments', 'liabilities'], transactions: { days_requested: HISTORY_DAYS }
      })
    }))
    if (!link.hosted_link_url) throw new Error('Plaid did not return a sign-in page. Try again.')
    if (attempt.signal.aborted) return { type: 'cancelled' }
    const page = new URL(link.hosted_link_url)
    if (page.protocol !== 'https:' || !/(^|\.)plaid\.com$/.test(page.hostname)) throw new Error('Plaid sent a sign-in page from an address that is not theirs, so it was not opened.')
    await this.#options.desktop.openExternal(page.href)

    const items = await this.#waitForOwner(client, link.link_token, attempt.signal)
    if (this.#link === attempt) this.#link = null
    if (items === null || (!repairing && items.length === 0)) return { type: 'cancelled' }
    if (repairing) {
      await this.#syncOne(db, repairing.id)
      return { type: 'connected', institution: repairing.institution }
    }
    const institutions: string[] = []
    let duplicate = ''
    for (const item of items) {
      // Plaid only counts a connection once its login is asked for, so a bank that is already here is let go before that.
      if (this.#isHere(db, item)) duplicate = item.institution?.name ?? 'This bank'
      else institutions.push(await this.#addItem(db, client, item.public_token, item.institution?.name ?? null))
    }
    return institutions.length ? { type: 'connected', institution: institutions.join(', ') } : { type: 'duplicate', institution: duplicate }
  }

  /** True when the same bank already shares one of these accounts. Another person's login at the same bank has other accounts. */
  #isHere(db: Database, { institution, accounts }: Plaid.LinkSessionItemAddResult): boolean {
    const known = db.all<{ name: string; mask: string | null }>('SELECT a.name, a.mask FROM accounts a JOIN connections c ON c.id = a.connection_id WHERE c.institution = ?', institution?.name ?? '')
    return accounts.some((a) => known.some((k) => a.mask ? k.mask === a.mask : k.name === a.name))
  }

  async #waitForOwner(client: PlaidClient, linkToken: string, signal: AbortSignal): Promise<Plaid.LinkSessionItemAddResult[] | null> {
    const deadline = Date.now() + LINK_LIMIT_MS
    while (Date.now() < deadline) {
      try {
        await sleep(this.#pollEvery, undefined, { signal })
      } catch {
        return null
      }
      let sessions: Plaid.LinkTokenGetSessionsResponse[]
      try {
        sessions = (await this.#ask(() => client.link.getToken({ link_token: linkToken }))).link_sessions ?? []
      } catch (error) {
        // A dropped connection should not end a sign-in that is still going on in the browser.
        if ((error as BankError).code === 'NETWORK') continue
        throw error
      }
      if (signal.aborted) return null
      const finished = sessions.filter((s) => s.finished_at)
      const items = finished.flatMap((s) => s.results?.item_add_results ?? [])
      if (items.length) return items
      // Signing in again returns no new item, only an end without an exit.
      if (finished.some((s) => !s.exit && !s.on_exit)) return []
      if (finished.length && finished.length === sessions.length) return null
    }
    return null
  }

  connectSandbox(db: Database): Promise<Connected> { return this.#track(this.#connectSandbox(db)) }
  async #connectSandbox(db: Database): Promise<Connected> {
    const keys = this.#keys()
    if (keys.environment !== 'sandbox') throw new Error('Test banks only work with sandbox keys. Enter those in Settings first.')
    const client = this.#client(keys)
    this.#options.desktop.encrypt('check')
    // This test user has two years of transactions, investments and every kind of debt in one connection.
    const { public_token: publicToken } = await this.#ask(() => client.sandbox.createPublicToken({
      institution_id: SANDBOX_BANK, initial_products: ['transactions', 'investments', 'liabilities'],
      options: { override_username: 'user_good', override_password: 'pass_good', transactions: { days_requested: HISTORY_DAYS } }
    }))
    return { type: 'connected', institution: await this.#addItem(db, client, publicToken, null) }
  }

  async #addItem(db: Database, client: PlaidClient, publicToken: string, name: string | null): Promise<string> {
    const { access_token: accessToken, item_id: itemId } = await this.#ask(() => client.item.exchangePublicToken({ public_token: publicToken }))
    this.#countOne(db)
    const id = randomUUID()
    let institution: string
    try {
      institution = name ?? (await this.#ask(() => client.item.get({ access_token: accessToken }))).item.institution_name ?? 'Bank'
      db.run('INSERT INTO connections (id, item_id, institution, access_token, created_at) VALUES (?, ?, ?, ?, ?)', id, itemId, institution, this.#options.desktop.encrypt(accessToken), this.#options.now())
    } catch (error) {
      // Without a stored login the bank could never be synced or removed, so let go of it at Plaid too.
      await this.#ask(() => client.item.remove({ access_token: accessToken })).catch(() => undefined)
      throw error
    }
    // The bank is connected even if its first sync fails. The reason shows on the connection.
    await this.#syncOne(db, id)
    return institution
  }

  remove(db: Database, id: string): Promise<void> { return this.#track(this.#remove(db, id)) }
  async #remove(db: Database, id: string): Promise<void> {
    await this.#syncing.get(id)
    const stored = this.#stored(db, id)
    if (stored) {
      const client = this.#client()
      // A login saved on another computer cannot be read here. The owner can still clear out what is local.
      let accessToken: string | null = null
      try { accessToken = this.#options.desktop.decrypt(stored.accessToken) } catch { /* handled below */ }
      if (accessToken !== null) {
        const token = accessToken
        try {
          await this.#ask(() => client.item.remove({ access_token: token }))
        } catch (error) {
          if (!ALREADY_GONE.has((error as BankError).code)) throw error
        }
      }
    }
    const count = this.used(db)
    if (count) db.setMeta(USED, String(count.used))
    db.transaction(() => {
      db.run('DELETE FROM recurring_choices WHERE EXISTS (SELECT 1 FROM accounts a WHERE a.connection_id = ? AND instr(recurring_choices.id, a.id) > 0)', id)
      db.run('DELETE FROM connections WHERE id = ?', id)
      db.run('DELETE FROM securities WHERE id NOT IN (SELECT security_id FROM holdings) AND id NOT IN (SELECT security_id FROM activity WHERE security_id IS NOT NULL)')
      refreshRecurring(db, this.#options.today())
    })
  }

  /** Two calls at once share one run. */
  sync(db: Database): Promise<SyncReport> {
    let report = this.#reports.get(db)
    if (!report) {
      report = this.#track(this.#syncAll(db)).finally(() => this.#reports.delete(db))
      this.#reports.set(db, report)
    }
    return report
  }

  async #syncAll(db: Database): Promise<SyncReport> {
    const connections = db.all<{ id: string; institution: string }>('SELECT id, institution FROM connections WHERE access_token IS NOT NULL ORDER BY created_at')
    if (connections.length) this.#keys()
    const results = await Promise.all(connections.map(async (c) => ({ institution: c.institution, result: await this.#syncOne(db, c.id) })))
    const report: SyncReport = { connections: connections.length, added: 0, modified: 0, removed: 0, errors: [] }
    for (const { institution, result } of results) {
      report.added += result.added
      report.modified += result.modified
      report.removed += result.removed
      report.errors.push(...result.problems.map((message) => ({ institution, message })))
    }
    return report
  }

  #syncOne(db: Database, id: string): Promise<ConnectionResult> {
    let run = this.#syncing.get(id)
    if (!run) {
      run = this.#pull(db, id).finally(() => this.#syncing.delete(id))
      this.#syncing.set(id, run)
    }
    return run
  }

  /** Never throws: a problem is written on the connection and returned, so other banks carry on. */
  async #pull(db: Database, id: string): Promise<ConnectionResult> {
    const { today, now, desktop } = this.#options
    try {
      const stored = this.#stored(db, id)
      if (!stored) return { added: 0, modified: 0, removed: 0, problems: [] }
      const { batch, problems } = await this.#fetchBatch(this.#client(), desktop.decrypt(stored.accessToken), stored)
      // What happened before the bank was added is history, not a list of things to review.
      const counts = applyBankBatch(db, id, batch, { today: today(), now: now(), reviewedBefore: addDays(stored.createdAt.slice(0, 10), -7), snapshots: true })
      return { ...counts, problems }
    } catch (error) {
      const code = error instanceof BankError ? error.code : ''
      const internal = !(error instanceof Error) || (error as { name?: string }).name === 'SqliteError' || error instanceof TypeError
      const message = internal ? `${APP_NAME} could not read what this bank sent. Try again later.` : error.message
      db.run('UPDATE connections SET status = ?, error = ? WHERE id = ?', NEEDS_LOGIN.has(code) ? 'needs_login' : 'error', message, id)
      return { added: 0, modified: 0, removed: 0, problems: [message] }
    }
  }

  async #fetchBatch(client: PlaidClient, accessToken: string, stored: StoredConnection): Promise<{ batch: BankBatch; problems: string[] }> {
    const { today } = this.#options
    const problems: string[] = []
    const changes = await this.#fetchTransactions(client, accessToken, stored.cursor, stored.lastSyncedAt === null)
    const { accounts } = await this.#ask(() => client.accounts.get({ access_token: accessToken }))
    const mapped = accounts.map((a) => toAccount(a, stored.institution))

    /** Trouble with one of these must not hold back the transactions. */
    const extra = async <T>(name: string, wanted: boolean, load: () => Promise<T>): Promise<T | null> => {
      if (!wanted) return null
      try {
        return await load()
      } catch (error) {
        const { code, message } = error as BankError
        if (NEEDS_LOGIN.has(code)) throw error
        if (!NOT_OFFERED.has(code)) problems.push(`${name} did not update. ${message}`)
        return null
      }
    }
    const since = addDays(today(), -HISTORY_DAYS + 1)
    const [investments, liabilities] = await Promise.all([
      extra('Investments', mapped.some((a) => a.kind === 'investment'), async () => {
        const { holdings, securities } = await this.#askPatiently(() => client.investments.getHoldings({ access_token: accessToken }))
        const page = await this.#askPatiently(() => client.investments.getTransactions({ access_token: accessToken, start_date: since, end_date: today(), options: { count: 500 } }))
        const transactions = [...page.data]
        const all = new Map([...page.response.securities, ...securities].map((s) => [s.security_id, s]))
        while (page.hasNextPage()) {
          await this.#ask(() => page.getNextPage())
          transactions.push(...page.data)
          for (const s of page.response.securities) if (!all.has(s.security_id)) all.set(s.security_id, s)
        }
        return toInvestments(holdings, [...all.values()], transactions, since, today())
      }),
      extra('Debts', mapped.some((a) => a.kind === 'credit' || a.kind === 'loan'), async () =>
        toLiabilities((await this.#askPatiently(() => client.liabilities.get({ access_token: accessToken }))).liabilities))
    ])
    // Rows can still arrive for an account the owner has closed or stopped sharing. There is nothing to attach them to.
    const known = new Set(mapped.map((a) => a.id))
    const ours = <T extends { accountId: string }>(rows: T[]): T[] => rows.filter((row) => known.has(row.accountId))
    return {
      batch: {
        ...changes, accounts: mapped, transactions: ours(changes.transactions), liabilities: liabilities && ours(liabilities),
        investments: investments && { ...investments, holdings: ours(investments.holdings), activity: ours(investments.activity) }
      },
      problems
    }
  }

  /** Everything since the cursor. A brand new bank sends its history in stages, so the first import waits until it goes quiet. One with only investments never gets a cursor, so a missing cursor does not mean it is new. */
  async #fetchTransactions(client: PlaidClient, accessToken: string, start: string | null, firstTime: boolean): Promise<Pick<BankBatch, 'transactions' | 'removed' | 'cursor'>> {
    const deadline = Date.now() + READY_LIMIT_MS
    let cursor = start
    let restarts = 0
    let quiet = 0
    let latest = new Map<string, Plaid.Transaction>()
    let removed = new Set<string>()
    for (;;) {
      let page: Plaid.TransactionsSyncResponse
      try {
        page = await this.#ask(() => client.transactions.sync({
          access_token: accessToken, count: 500, ...(cursor ? { cursor } : {}), options: { include_original_description: true, personal_finance_category_version: 'v2', ...(start ? {} : { days_requested: HISTORY_DAYS }) }
        }))
      } catch (error) {
        const { code } = error as BankError
        if (code === 'PRODUCT_NOT_READY' && Date.now() + this.#pollEvery < deadline) {
          await sleep(this.#pollEvery)
          continue
        }
        // The data moved while we were paging. Pages already read may be stale, so start again from the saved cursor.
        if (code !== 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' || restarts++ >= MAX_RESTARTS) throw error
        cursor = start
        latest = new Map()
        removed = new Set()
        continue
      }
      for (const t of [...page.added, ...page.modified]) { latest.set(t.transaction_id, t); removed.delete(t.transaction_id) }
      for (const { transaction_id: id } of page.removed) { latest.delete(id); removed.add(id) }
      cursor = page.next_cursor || cursor
      if (page.has_more) continue
      quiet = page.transactions_update_status === 'HISTORICAL_UPDATE_COMPLETE' && page.added.length === 0 && latest.size > 0 ? quiet + 1 : 0
      if (!firstTime || quiet >= QUIET_ANSWERS || Date.now() + this.#pollEvery > deadline) break
      await sleep(this.#pollEvery)
    }
    return { transactions: [...latest.values()].map(toTransaction), removed: [...removed], cursor }
  }

  #stored(db: Database, id: string): StoredConnection | undefined {
    return db.get<StoredConnection>('SELECT id, institution, access_token AS accessToken, cursor, created_at AS createdAt, last_synced_at AS lastSyncedAt FROM connections WHERE id = ? AND access_token IS NOT NULL', id)
  }
  /** A random id for Plaid, which asks that it say nothing about the person. */
  #ownerId(db: Database): string {
    const known = db.getMeta('plaid_owner')
    if (known) return known
    const id = randomUUID()
    db.setMeta('plaid_owner', id)
    return id
  }
}
interface ConnectionResult { added: number; modified: number; removed: number; problems: string[] }
