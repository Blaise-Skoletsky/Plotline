import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tidyName } from './plaid-map'
import { account, FakePlaid, purchase, start, type Harness } from './testing/harness'

async function connected(plaid = new FakePlaid()): Promise<Harness & { plaid: FakePlaid }> {
  if (!plaid.pages.has('')) plaid.pages.set('', { next_cursor: 'c0', added: [purchase('first', 5, 'First')] })
  const harness = start({ fetch: plaid.fetch })
  await harness.core.connectSandboxBank()
  return Object.assign(harness, { plaid })
}
const nothing = { added: 0, modified: 0, removed: 0, errors: [] }

it('does not wait again for history from a bank that only has investments', async () => {
  const plaid = new FakePlaid()
  plaid.pages.set('', [{ next_cursor: '', added: [purchase('first', 5, 'First')] }, { next_cursor: '', added: [] }])
  const { core } = await connected(plaid)
  const before = plaid.count('/transactions/sync')
  expect(await core.sync()).toMatchObject(nothing)
  expect(plaid.count('/transactions/sync') - before).toBe(1)
})

describe('signs and units', () => {
  it('turns Plaid dollars into our cents, with money out and money owed negative', async () => {
    const plaid = new FakePlaid()
    plaid.accounts = [account('checking', 'depository', 'checking', 1234.56), account('card', 'credit', 'credit card', 410.1), account('ira', 'investment', 'ira', 500), account('loan', 'loan', 'student', 65_262), account('paid', 'credit', 'credit card', 0)]
    plaid.pages.set('', { next_cursor: 'c1', added: [purchase('out', 19.99, 'Target'), purchase('in', -1000.01, 'Employer')] })
    plaid.liabilities = {
      credit: [{ account_id: 'card', aprs: [{ apr_percentage: 27.99, apr_type: 'cash_apr' }, { apr_percentage: 20.99, apr_type: 'purchase_apr' }], is_overdue: false, minimum_payment_amount: 25, next_payment_due_date: '2026-07-01' }],
      student: [{ account_id: 'loan', interest_rate_percentage: 5.25, is_overdue: true, minimum_payment_amount: 310, next_payment_due_date: '2026-07-05', origination_principal_amount: 70_000, ytd_interest_paid: 280.55 }]
    }
    const { core } = await connected(plaid)
    expect((await core.listAccounts()).map((a) => [a.id, a.kind, a.balance])).toEqual([['checking', 'cash', 123_456], ['card', 'credit', -41_010], ['ira', 'investment', 50_000], ['loan', 'loan', -6_526_200], ['paid', 'credit', 0]])
    expect(Object.fromEntries((await core.listTransactions({})).rows.map((t) => [t.id, t.amount]))).toEqual({ out: -1999, in: 100_001 })
    expect(await core.listDebts()).toMatchObject([
      { accountId: 'loan', type: 'student loan', owed: 6_526_200, apr: 0.0525, minimumPayment: 31_000, isOverdue: true, originalPrincipal: 7_000_000, ytdInterest: 28_055 },
      { accountId: 'card', type: 'credit card', owed: 41_010, apr: 0.2099 }, { accountId: 'paid', owed: 0 }
    ])
    expect(await core.getTaxFacts({ year: 2026 })).toMatchObject({ studentLoanInterest: 28_055 })
  })

  it('reads investments, drops cancelled trades and reports gains outside retirement accounts', async () => {
    const plaid = new FakePlaid()
    plaid.accounts = [account('broker', 'investment', 'brokerage', 1100), account('roth', 'investment', 'roth', 0)]
    const trade = (id: string, type: string, subtype: string, date: string, quantity: number, amount: number, more = {}) => ({ investment_transaction_id: id, account_id: 'broker', security_id: 'vti', type, subtype, date, quantity, amount, price: 100, fees: 0, name: id, ...more })
    plaid.holdings = {
      securities: [{ security_id: 'vti', ticker_symbol: 'VTI', name: 'Total Market', type: 'etf', close_price: 108, close_price_as_of: '2026-06-12' }],
      holdings: [{ account_id: 'broker', security_id: 'vti', quantity: 10, institution_price: 110, institution_price_as_of: '2026-06-15', institution_value: 1100, cost_basis: 900 }]
    }
    plaid.investmentTransactions = [
      trade('buy', 'buy', 'buy', '2025-01-02', 15, 1350), trade('sell', 'sell', 'sell', '2026-03-02', -5, -600), trade('dividend', 'cash', 'dividend', '2026-03-20', 0, -12.5),
      trade('oops', 'buy', 'buy', '2026-04-01', 99, 9999), trade('undo', 'cancel', 'cancel', '2026-04-02', -99, -9999, { cancel_transaction_id: 'oops' }),
      trade('sheltered', 'cash', 'dividend', '2026-03-20', 0, -70, { account_id: 'roth' })
    ]
    const { core } = await connected(plaid)
    const { holdings, activity } = await core.getPortfolio()
    expect(holdings).toMatchObject([{ ticker: 'VTI', assetClass: 'etf', quantity: 10, value: 110_000, costBasis: 90_000, dayChange: 2000 }])
    expect(Object.fromEntries(activity.map((a) => [a.id, a.amount]))).toEqual({ buy: -135_000, sell: 60_000, dividend: 1250, sheltered: 7000 })
    expect(await core.getTaxFacts({ year: 2026 })).toMatchObject({ dividends: 1250, realizedLongTerm: 15_000, realizedShortTerm: 0, gainsIncomplete: false })
    expect((await core.getPlanSeed()).start).toMatchObject({ taxable: 1100, taxableBasis: 900 })
  })

  describe('gains it cannot fully know', () => {
    const trade = (id: string, type: string, date: string, quantity: number, amount: number | null, more = {}) => ({ investment_transaction_id: id, account_id: 'broker', security_id: 'vti', type, subtype: type, date, quantity, amount, price: 100, fees: 0, name: id, ...more })
    const facts = async (held: number, transactions: ReturnType<typeof trade>[]) => {
      const plaid = new FakePlaid()
      plaid.accounts = [account('broker', 'investment', 'brokerage', held * 100)]
      plaid.holdings = {
        securities: [{ security_id: 'vti', ticker_symbol: 'VTI', name: 'Total Market', type: 'etf', close_price: 100, close_price_as_of: '2026-06-12' }],
        holdings: held ? [{ account_id: 'broker', security_id: 'vti', quantity: held, institution_price: 100, institution_price_as_of: '2026-06-15', institution_value: held * 100, cost_basis: null }] : []
      }
      plaid.investmentTransactions = transactions
      return (await connected(plaid)).core.getTaxFacts({ year: 2026 })
    }

    it('sells shares bought before the history starts first, and says their cost is missing', async () => {
      // 100 shares are older than anything on file, so the 10 sold are not the 10 bought in January.
      expect(await facts(100, [trade('buy', 'buy', '2026-01-05', 10, 1000), trade('sell', 'sell', '2026-03-02', -10, -1200)]))
        .toMatchObject({ realizedShortTerm: 0, realizedLongTerm: 0, gainsIncomplete: true })
    })
    it('spreads the cost over the new shares after a split', async () => {
      expect(await facts(10, [trade('buy', 'buy', '2024-08-05', 10, 1000), trade('split', 'transfer', '2025-06-02', 10, 0, { subtype: 'split' }), trade('sell', 'sell', '2026-03-02', -10, -600)]))
        .toMatchObject({ realizedLongTerm: 10_000, gainsIncomplete: false })
    })
    it('works out a missing amount from the price, and never takes an unknown one for zero', async () => {
      expect(await facts(0, [trade('buy', 'buy', '2026-01-05', 10, null, { price: 90 }), trade('sell', 'sell', '2026-03-02', -10, -1000)])).toMatchObject({ realizedShortTerm: 10_000, gainsIncomplete: false })
      expect(await facts(0, [trade('buy', 'buy', '2026-01-05', 10, null, { price: null }), trade('sell', 'sell', '2026-03-02', -10, -1000)])).toMatchObject({ realizedShortTerm: 0, gainsIncomplete: true })
      expect(await facts(0, [trade('buy', 'buy', '2026-01-05', 10, 900), trade('sell', 'sell', '2026-03-02', -10, null, { price: null })])).toMatchObject({ realizedShortTerm: 0, gainsIncomplete: true })
    })
    it('counts the gains a fund pays out as dividends, not as a deposit', async () => {
      expect(await facts(0, [trade('payout', 'cash', '2026-03-02', 0, -250, { subtype: 'long-term capital gain' })])).toMatchObject({ dividends: 25_000 })
    })
  })

  it('files year-to-date interest under the year of the last payment', async () => {
    const plaid = new FakePlaid()
    plaid.accounts = [account('home', 'loan', 'mortgage', 300_000)]
    const mortgage = (ytd: number, paid: string) => { plaid.liabilities = { mortgage: [{ account_id: 'home', interest_rate: { percentage: 6, type: 'fixed' }, next_monthly_payment: 2000, next_payment_due_date: null, past_due_amount: 0, origination_principal_amount: 320_000, ytd_interest_paid: ytd, last_payment_date: paid }] } }
    mortgage(16_500, '2026-11-01')
    plaid.pages.set('', { next_cursor: 'c0', added: [purchase('first', 5, 'First', { account_id: 'home' })] })
    const { core, setToday } = await connected(plaid)
    const interest = async (year: number) => (await core.getTaxFacts({ year })).mortgageInterest
    setToday('2027-01-04')
    mortgage(18_000, '2026-12-01')
    await core.sync()
    expect([await interest(2026), await interest(2027)]).toEqual([1_800_000, 0])
    // Some lenders start again from zero before the first payment of the year.
    mortgage(0, '2026-12-01')
    await core.sync()
    expect(await interest(2026)).toBe(1_800_000)
    setToday('2027-01-15')
    mortgage(1490, '2027-01-10')
    await core.sync()
    expect([await interest(2026), await interest(2027)]).toEqual([1_800_000, 149_000])
  })

  it('makes bank text readable', () => {
    expect(tidyName('CREDIT CARD 3333 PAYMENT *//')).toBe('Credit Card 3333 Payment')
    expect(tidyName('Touchstone Climbing')).toBe('Touchstone Climbing')
  })
})

describe('sync', () => {
  it('waits for history that arrives in stages, then adds nothing the second time', async () => {
    const plaid = new FakePlaid()
    plaid.pages.set('', { next_cursor: 'c1', added: [purchase('a', 1, 'A')] })
    plaid.pages.set('c1', [{ next_cursor: 'c1' }, { next_cursor: 'c2', has_more: true, added: [purchase('b', 2, 'B')] }])
    plaid.pages.set('c2', { next_cursor: 'c3', added: [purchase('c', 3, 'C')] })
    const { core } = await connected(plaid)
    expect((await core.listTransactions({})).total).toBe(3)
    expect(await core.sync()).toEqual({ connections: 1, ...nothing })
  })

  it('changes nothing when Plaid sends the same rows again', async () => {
    const { core, plaid, restart } = await connected()
    const page = { added: [purchase('a', 1, 'A'), purchase('b', 2, 'B')], removed: [{ transaction_id: 'gone', account_id: 'checking' }] }
    plaid.pages.set('c0', { next_cursor: 'c1', ...page })
    expect(await core.sync()).toMatchObject({ added: 2 })
    plaid.pages.set('c1', { next_cursor: 'c2', ...page })
    const again = restart()
    expect(await again.sync()).toMatchObject(nothing)
    expect((await again.listTransactions({})).total).toBe(3)
  })

  it('keeps neither rows nor cursor from a sync that stops halfway, and recovers on the next', async () => {
    const { core, plaid } = await connected()
    plaid.pages.set('c0', { next_cursor: 'c1', has_more: true, added: [purchase('a', 1, 'A')] })
    plaid.pages.set('c1', { next_cursor: 'c2', added: [purchase('b', 2, 'B')] })
    plaid.fail('/accounts/get', 'INSTITUTION_DOWN')
    expect((await core.sync()).errors).toHaveLength(1)
    expect((await core.listTransactions({})).total).toBe(1)
    expect(await core.listConnections()).toMatchObject([{ status: { type: 'error' } }])
    expect(await core.sync()).toMatchObject({ added: 2, errors: [] })
    expect(await core.listConnections()).toMatchObject([{ status: { type: 'ok' } }])
  })

  it('starts over from the saved cursor when the data moves while paging', async () => {
    const { core, plaid } = await connected()
    plaid.pages.set('c0', [{ next_cursor: 'stale', has_more: true, added: [purchase('withdrawn', 9, 'Old')] }, { next_cursor: 'c1', added: [purchase('a', 1, 'A')] }])
    plaid.pages.set('stale', { error: 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' })
    expect(await core.sync()).toMatchObject({ added: 1, errors: [] })
    expect((await core.listTransactions({})).rows.map((t) => t.id).sort()).toEqual(['a', 'first'])
  })

  it('carries every edit from a pending transaction to the posted one', async () => {
    const { core, plaid } = await connected()
    plaid.pages.set('c0', { next_cursor: 'c1', added: [purchase('pending', 40, 'Bistro', { pending: true, date: '2026-06-14' })] })
    await core.sync()
    await core.updateTransactions({ ids: ['pending'], patch: { categoryId: 'gifts', notes: 'birthday', tags: ['Ana'], reviewed: true } })
    await core.splitTransaction({ id: 'pending', parts: [{ amount: -3000, categoryId: 'gifts' }, { amount: -1000, categoryId: 'coffee' }] })
    plaid.pages.set('c1', { next_cursor: 'c2', added: [purchase('posted', 46, 'Bistro', { pending_transaction_id: 'pending', date: '2026-06-15' })], removed: [{ transaction_id: 'pending', account_id: 'checking' }] })
    expect(await core.sync()).toMatchObject({ added: 0, modified: 1, removed: 0 })
    const { rows } = await core.listTransactions({ search: 'bistro' })
    // The tip lands on the larger part, so the parts still add up to the original.
    expect(rows.map((t) => [t.categoryId, t.amount, t.pending, t.date, t.notes, t.tags]).sort()).toEqual([
      ['coffee', -1000, false, '2026-06-15', 'birthday', ['Ana']], ['gifts', -3600, false, '2026-06-15', 'birthday', ['Ana']]
    ])
    const [part] = rows
    await core.splitTransaction({ id: part!.splitParentId!, parts: [] })
    expect((await core.listTransactions({ search: 'bistro' })).rows).toMatchObject([{ amount: -4600, categoryId: 'gifts', notes: 'birthday', reviewed: true }])
  })

  it('removes what the bank removed', async () => {
    const { core, plaid } = await connected()
    plaid.pages.set('c0', { next_cursor: 'c1', added: [purchase('a', 1, 'A')], removed: [{ transaction_id: 'first', account_id: 'checking' }] })
    expect(await core.sync()).toMatchObject({ added: 1, removed: 1 })
    expect((await core.listTransactions({})).rows.map((t) => t.id)).toEqual(['a'])
  })

  it('shares one run between calls made at the same time', async () => {
    const { core, plaid } = await connected()
    const before = plaid.count('/accounts/get')
    const [first, second] = await Promise.all([core.sync(), core.sync()])
    expect(first).toEqual(second)
    expect(plaid.count('/accounts/get')).toBe(before + 1)
  })

  it('marks a bank that needs a new sign-in and still syncs the others', async () => {
    const { core, plaid } = await connected()
    plaid.accounts = [account('other', 'depository', 'checking', 5)]
    plaid.pages.set('', { next_cursor: 'd0', added: [purchase('other-first', 5, 'First', { account_id: 'other' })] })
    await core.connectSandboxBank()
    plaid.loggedOut.add('access-1')
    plaid.pages.set('d0', { next_cursor: 'd1', added: [purchase('new', 1, 'A', { account_id: 'other' })] })
    const report = await core.sync()
    expect(report).toMatchObject({ connections: 2, added: 1 })
    expect(report.errors).toHaveLength(1)
    expect((await core.listConnections()).map((c) => c.status.type).sort()).toEqual(['needs_login', 'ok'])
  })

  it('keeps transactions when investments fail, and waits out a product that is not ready', async () => {
    const plaid = new FakePlaid()
    plaid.accounts = [account('checking', 'depository', 'checking', 10), account('ira', 'investment', 'ira', 10)]
    plaid.fail('/investments/holdings/get', 'PRODUCT_NOT_READY', 'PRODUCT_NOT_READY')
    const { core } = await connected(plaid)
    expect(plaid.count('/investments/holdings/get')).toBe(3)
    plaid.fail('/investments/holdings/get', 'INSTITUTION_DOWN')
    plaid.pages.set('c0', { next_cursor: 'c1', added: [purchase('a', 1, 'A')] })
    const report = await core.sync()
    expect(report.added).toBe(1)
    expect(report.errors).toHaveLength(1)
  })
})

describe('connecting and removing a bank', () => {
  const ended = { link_session_id: 's', finished_at: '2026-06-15T12:00:00Z' }
  const added = { ...ended, results: { item_add_results: [{ public_token: 'public', institution: { name: 'Tidewater', institution_id: 'ins_1' }, accounts: [] }] } }
  const left = { ...ended, exit: { error: null, metadata: null } }

  it('opens the hosted page, waits for the owner and stores an encrypted login', async () => {
    const plaid = new FakePlaid()
    plaid.pages.set('', { next_cursor: 'c1', added: [purchase('a', 1, 'A')] })
    plaid.linkSessions = [{ link_session_id: 's' }]
    const { core, opened, dataDir } = start({ fetch: plaid.fetch })
    const done = core.connectBank()
    await expect.poll(() => plaid.count('/link/token/get')).toBeGreaterThan(1)
    plaid.linkSessions = [added]
    expect(await done).toEqual({ type: 'connected', institution: 'Tidewater' })
    expect(opened).toEqual(['https://secure.plaid.com/hl/test'])
    expect(plaid.requests.find((r) => r.path === '/link/token/create')?.body).toMatchObject({ hosted_link: {}, products: ['transactions'], transactions: { days_requested: 730 } })
    core.close()
    expect(readFileSync(join(dataDir, 'sandbox.db')).includes('access-1')).toBe(false)
  })

  it('signs in to the same bank again without adding a new one', async () => {
    const { core, plaid } = await connected()
    plaid.loggedOut.add('access-1')
    await core.sync()
    const [connection] = await core.listConnections()
    expect(connection).toMatchObject({ status: { type: 'needs_login' } })
    plaid.linkSessions = [ended]
    plaid.pages.set('c0', { next_cursor: 'c1', added: [purchase('a', 1, 'A')] })
    const done = core.connectBank(connection!.id)
    plaid.loggedOut.clear()
    expect(await done).toEqual({ type: 'connected', institution: 'First Platypus Bank' })
    const request = plaid.requests.find((r) => r.path === '/link/token/create')!.body
    expect(request).toMatchObject({ access_token: 'access-1' })
    expect(request).not.toHaveProperty('products')
    expect(plaid.count('/item/public_token/exchange')).toBe(1)
    expect(await core.listConnections()).toMatchObject([{ id: connection!.id, status: { type: 'ok' } }])
    expect((await core.listTransactions({})).total).toBe(2)
  })

  it('ends as cancelled when the owner leaves, cancels, or starts another', async () => {
    const plaid = new FakePlaid()
    const { core } = start({ fetch: plaid.fetch })
    const waiting = async (calls: number) => expect.poll(() => plaid.count('/link/token/get')).toBeGreaterThan(calls)
    const first = core.connectBank()
    await waiting(0)
    const second = core.connectBank()
    expect(await first).toEqual({ type: 'cancelled' })
    await waiting(plaid.count('/link/token/get'))
    await core.cancelConnect()
    expect(await second).toEqual({ type: 'cancelled' })
    plaid.linkSessions = [left]
    expect(await core.connectBank()).toEqual({ type: 'cancelled' })
    expect(await core.listConnections()).toEqual([])
  })

  it('keeps made-up banks in a file of their own, apart from real accounts', async () => {
    const { core, plaid } = await connected()
    expect(await core.listConnections()).toHaveLength(1)
    await core.savePlaidKeys({ clientId: 'test-client', secret: 'real-secret-value' })
    expect(await core.listConnections()).toEqual([])
    expect((await core.listTransactions({})).total).toBe(0)
    const before = plaid.requests.length
    expect(await core.sync()).toMatchObject({ connections: 0 })
    expect(plaid.requests).toHaveLength(before)
    await expect(core.connectSandboxBank()).rejects.toThrow('sandbox')
    await core.savePlaidKeys({ clientId: 'test-client', secret: 'test-secret-value' })
    expect(await core.listConnections()).toHaveLength(1)
  })

  it('never stores a login it cannot encrypt', async () => {
    const plaid = new FakePlaid()
    const { core, system } = start({ fetch: plaid.fetch })
    system.encryption = false
    await expect(core.connectSandboxBank()).rejects.toThrow('encrypt')
    expect(plaid.count('/item/public_token/exchange')).toBe(0)
  })

  it('takes keys on the screen, after Plaid accepts them, and never shows one', async () => {
    const plaid = new FakePlaid()
    const harness = start({ fetch: plaid.fetch, keys: false }), { core } = harness
    expect(core.getStatus()).toMatchObject({ plaid: { environment: null, readableFile: null } })
    await expect(core.connectSandboxBank()).rejects.toThrow('Settings')
    const error = await Promise.resolve(core.savePlaidKeys({ clientId: 'test-client', secret: 'wrong-secret' })).catch((e: Error) => e)
    expect(String(error)).toMatch(/did not accept these keys/)
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain('wrong-secret')
    plaid.fail('/institutions/get', ...Array<string>(6).fill('OFFLINE'))
    await expect(core.savePlaidKeys({ clientId: 'test-client', secret: 'real-secret-value' })).rejects.toThrow('Could not reach Plaid')
    expect(core.getStatus()).toMatchObject({ plaid: { environment: null } })
    plaid.failures.clear()
    const saved = await core.savePlaidKeys({ clientId: ' test-client ', secret: ' real-secret-value\n' })
    expect(saved.plaid).toEqual({ environment: 'production', readableFile: null })
    expect(JSON.stringify(saved)).not.toContain('secret-value')
    expect(harness.restart().getStatus()).toMatchObject({ plaid: { environment: 'production' } })
  })

  it('does not add a bank that is already here, or ask Plaid for its login', async () => {
    const plaid = new FakePlaid()
    const { core } = start({ fetch: plaid.fetch, keys: false })
    await core.savePlaidKeys({ clientId: 'test-client', secret: 'real-secret-value' })
    plaid.pages.set('', { next_cursor: 'c1', added: [purchase('a', 40, 'Books')] })
    const signedIn = (accounts: object[]) => { plaid.linkSessions = [{ link_session_id: 's', finished_at: 'now', results: { item_add_results: [{ public_token: 'p', accounts, institution: { name: 'First Platypus Bank', institution_id: 'ins_1' } }] } }] }
    signedIn([{ id: 'x', name: 'checking', mask: '0000' }])
    expect(await core.getConnectionsUsed()).toEqual({ used: 0, limit: 10 })
    expect(await core.connectBank()).toEqual({ type: 'connected', institution: 'First Platypus Bank' })
    expect(await core.connectBank()).toEqual({ type: 'duplicate', institution: 'First Platypus Bank' })
    expect(plaid.count('/item/public_token/exchange')).toBe(1)
    expect(await core.listConnections()).toHaveLength(1)
    // Someone else's login at the same bank.
    plaid.accounts = [account('theirs', 'depository', 'checking', 5)]
    signedIn([{ id: 'y', name: 'checking', mask: '7777' }])
    expect(await core.connectBank()).toMatchObject({ type: 'connected' })
    expect(await core.getConnectionsUsed()).toEqual({ used: 2, limit: 10 })
    for (const { id } of await core.listConnections()) await core.removeConnection(id)
    expect(await core.getConnectionsUsed()).toEqual({ used: 2, limit: 10 })
  })

  it('removes the bank at Plaid and its data here, or nothing when Plaid is out of reach', async () => {
    const { core, plaid } = await connected()
    const [connection] = await core.listConnections()
    plaid.fail('/item/remove', ...Array<string>(6).fill('OFFLINE'))
    await expect(core.removeConnection(connection!.id)).rejects.toThrow('Could not reach Plaid')
    expect((await core.listTransactions({})).total).toBe(1)
    plaid.failures.clear()
    await core.removeConnection(connection!.id)
    expect(await core.listAccounts()).toEqual([])
    expect((await core.listTransactions({})).total).toBe(0)
  })

  it('keeps real banks out of the demo', () => {
    expect(() => start({ profile: 'demo' }).core.connectBank()).toThrow('own data')
  })
})
