import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'
import type { Profile } from '@shared/types'
import { createCore, type Core } from '../core'

export interface Harness {
  core: Core
  dataDir: string
  saved: { name: string; contents: string }[]
  /** The last backup saved. Restoring picks this one. */
  backup: Uint8Array | null
  /** Turns the system's encryption off, or pretends to be another computer. */
  system: { encryption: boolean; account: number }
  opened: string[]
  setToday(date: string): void
  /** Closes the files and opens them again, as a restart would. */
  restart(): Core
}

export function start({ today = '2026-06-15', profile = 'live', fetch, keys = true }: {
  today?: string; profile?: Profile; fetch?: typeof globalThis.fetch; keys?: boolean
} = {}): Harness {
  const dataDir = mkdtempSync(join(tmpdir(), 'plotline-test-'))
  if (keys) writeFileSync(join(dataDir, '.env'), 'PLAID_CLIENT_ID=test-client\nPLAID_SECRET=test-secret-value\nPLAID_ENV=sandbox\n')
  let date = today
  const harness = { dataDir, saved: [], opened: [], backup: null, system: { encryption: true, account: 0x5a }, setToday: (next: string) => { date = next } } as unknown as Harness
  const open = (): Core => createCore({
    dataDir, fetch, pollEvery: 1, clock: () => new Date(`${date}T12:00:00`),
    desktop: {
      encrypt(text) {
        if (!harness.system.encryption) throw new Error('This computer cannot encrypt saved bank logins.')
        return Buffer.from(text).map((byte) => byte ^ harness.system.account)
      },
      decrypt: (data) => Buffer.from(Buffer.from(data).map((byte) => byte ^ harness.system.account)).toString(),
      version: '0.0.0',
      openExternal: async (url) => { harness.opened.push(url) },
      saveFile: async (name, contents) => {
        if (typeof contents === 'string') harness.saved.push({ name, contents })
        else harness.backup = contents
        return join(dataDir, name)
      },
      pickBackup: async () => harness.backup
    }
  })
  harness.core = open()
  harness.restart = () => { harness.core.close(); return harness.core = open() }
  void harness.core.setProfile(profile)
  onTestFinished(() => { harness.core.close(); rmSync(dataDir, { recursive: true, force: true }) })
  return harness
}

type Json = Record<string, unknown>

/** Answers Plaid's HTTP requests from a table, so the real SDK, paging and error handling all run. */
export class FakePlaid {
  readonly requests: { path: string; body: Json }[] = []
  accounts: Json[] = [account('checking', 'depository', 'checking', 1000), account('card', 'credit', 'credit card', 250)]
  /** The answers to /transactions/sync, by the cursor asked for. A list is used up in order, and its last one repeats. `error` fails that request. */
  readonly pages = new Map<string, Json | Json[]>()
  holdings: Json = { holdings: [], securities: [] }
  investmentTransactions: Json[] = []
  liabilities: Json = {}
  linkSessions: Json[] = []
  /** Errors to give before answering normally, by path. */
  readonly failures = new Map<string, string[]>()
  /** A bank whose login stopped working, by access token. */
  loggedOut = new Set<string>()
  /** The secret that works, by environment. */
  secrets: Record<string, string> = { sandbox: 'test-secret-value', production: 'real-secret-value' }
  items = 0

  fail(path: string, ...codes: string[]): void { this.failures.set(path, codes) }
  count(path: string): number { return this.requests.filter((r) => r.path === path).length }

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const { pathname: path, hostname } = new URL(input instanceof Request ? input.url : String(input))
    const sent = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get('plaid-secret')
    const body = JSON.parse(String(init?.body ?? '{}')) as Json
    this.requests.push({ path, body })
    if (path === '/institutions/get' && this.secrets[hostname.split('.')[0]!] !== (sent ?? body['secret'])) return Response.json({ error_type: 'INVALID_INPUT', error_code: 'INVALID_API_KEYS', error_message: 'developer text', display_message: null, request_id: 'r' }, { status: 400 })
    const answer = this.#answer(path, body)
    const code = this.failures.get(path)?.shift() ?? (this.loggedOut.has(String(body['access_token'])) ? 'ITEM_LOGIN_REQUIRED' : answer['error'])
    if (code === 'OFFLINE') throw new TypeError('fetch failed')
    if (code) return Response.json({ error_type: 'ITEM_ERROR', error_code: code, error_message: 'developer text', display_message: null, request_id: 'r' }, { status: 400 })
    return Response.json({ request_id: 'r', ...answer })
  }

  #answer(path: string, body: Json): Json {
    switch (path) {
      case '/link/token/create': return { link_token: `link-${this.count(path)}`, hosted_link_url: 'https://secure.plaid.com/hl/test', expiration: '2030-01-01T00:00:00Z' }
      case '/link/token/get': return { link_token: 'link', created_at: null, expiration: null, metadata: {}, link_sessions: this.linkSessions }
      case '/sandbox/public_token/create': return { public_token: 'public' }
      case '/item/public_token/exchange': return { access_token: `access-${++this.items}`, item_id: `item-${this.items}` }
      case '/institutions/get': return { institutions: [], total: 0 }
      case '/item/get': return { item: { institution_name: 'First Platypus Bank' }, status: null }
      case '/item/remove': return {}
      case '/accounts/get': return { accounts: this.accounts, item: {} }
      case '/transactions/sync': {
        const page = this.pages.get(String(body['cursor'] ?? ''))
        const next = Array.isArray(page) ? (page.length > 1 ? page.shift() : page[0]) : page
        return { transactions_update_status: 'HISTORICAL_UPDATE_COMPLETE', accounts: [], added: [], modified: [], removed: [], has_more: false, next_cursor: body['cursor'] ?? '', ...next }
      }
      case '/investments/holdings/get': return { accounts: [], item: {}, ...this.holdings }
      case '/investments/transactions/get': return { accounts: [], item: {}, securities: this.holdings['securities'], investment_transactions: this.investmentTransactions, total_investment_transactions: this.investmentTransactions.length }
      case '/liabilities/get': return { accounts: [], item: {}, liabilities: { credit: null, mortgage: null, student: null, ...this.liabilities } }
      default: throw new Error(`The fake has no answer for ${path}`)
    }
  }
}

export function account(id: string, type: string, subtype: string, current: number): Json {
  return { account_id: id, name: id, official_name: null, mask: '0000', type, subtype, balances: { current, available: null, limit: null, iso_currency_code: 'USD', unofficial_currency_code: null } }
}
/** `amount` is in Plaid's own sign: money out is positive. */
export function purchase(id: string, amount: number, merchant: string, more: Json = {}): Json {
  return {
    transaction_id: id, account_id: 'checking', amount, name: merchant.toUpperCase(), merchant_name: merchant, date: '2026-06-10', pending: false, pending_transaction_id: null,
    personal_finance_category: { primary: 'GENERAL_MERCHANDISE', detailed: 'GENERAL_MERCHANDISE_SUPERSTORES' }, ...more
  }
}
