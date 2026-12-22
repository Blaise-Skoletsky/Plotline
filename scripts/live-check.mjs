/**
 * Proves the live path: connects a Plaid sandbox bank inside the built app, syncs twice, checks the data, then removes the bank.
 *   npx electron-vite build --outDir out-data && node scripts/live-check.mjs [--out=out-data]
 * Uses the keys in .env and a data folder of its own. Prints counts only. Exits 1 if a check fails.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright'

const out = process.argv.find((a) => a.startsWith('--out='))?.slice(6) ?? 'out-data'
const dataDir = mkdtempSync(join(tmpdir(), 'plotline-live-'))
const app = await _electron.launch({ args: [join(out, 'main/index.js')], env: { ...process.env, APP_DATA_DIR: dataDir } })
const failures = []
const check = (name, passed) => { console.log(`${passed ? 'ok  ' : 'FAIL'} ${name}`); if (!passed) failures.push(name) }
const count = (items, key) => Object.entries(Object.groupBy(items, key)).map(([k, v]) => `${k} ${v.length}`).join(', ')

try {
  const page = await app.firstWindow()
  const call = async (method, ...input) => {
    const started = performance.now()
    const result = await page.evaluate(([m, i]) => window.desktop.call(m, i), [method, input])
    if (!result.ok) throw new Error(`${method}: ${result.message}`)
    return Object.assign(Object(result.value ?? {}), { ms: Math.round(performance.now() - started) })
  }
  const status = await call('setProfile', 'live')
  check('keys are read and the environment is sandbox', status.plaid.configured && status.plaid.environment === 'sandbox')

  const connected = await call('connectSandboxBank')
  console.log(`connected ${connected.institution} in ${(connected.ms / 1000).toFixed(1)} s`)
  const connections = await call('listConnections')
  check('the connection is healthy', connections.length === 1 && connections[0].status.type === 'ok' && connections[0].lastSyncedAt !== null)
  const accounts = await call('listAccounts')
  console.log(`accounts: ${count(accounts, (a) => a.kind)}`)
  check('cards and loans are negative', accounts.filter((a) => a.kind === 'credit' || a.kind === 'loan').every((a) => a.balance < 0))
  check('cash and investments are positive', accounts.filter((a) => a.kind === 'cash' || a.kind === 'investment').every((a) => a.balance > 0))

  const all = await call('listTransactions', {})
  const dates = all.rows.map((t) => t.date).sort()
  console.log(`transactions: ${all.total}, ${dates[0]} to ${dates.at(-1)}, ${all.rows.filter((t) => t.pending).length} pending, ${all.rows.filter((t) => !t.reviewed).length} to review`)
  check('about two years arrived', all.total > 300 && dates[0] < new Date(Date.now() - 600 * 864e5).toISOString().slice(0, 10))
  const from = (merchant) => all.rows.filter((t) => t.merchant.includes(merchant))
  check('spending is negative', from("McDonald's").length > 0 && from("McDonald's").every((t) => t.amount < 0 && t.categoryId === 'restaurants'))
  const interest = all.rows.filter((t) => t.originalName.startsWith('INTRST'))
  check('money in is positive', interest.length > 0 && interest.every((t) => t.amount === 422 && t.categoryId === 'interest'))
  check('card payments are transfers', all.rows.filter((t) => /credit card.*payment/i.test(t.originalName)).every((t) => t.categoryId === 'credit-card-payment'))

  const portfolio = await call('getPortfolio')
  console.log(`investments: ${portfolio.holdings.length} holdings, ${count(portfolio.activity, (a) => a.type)}`)
  check('buys cost money and sales bring it in', portfolio.activity.filter((a) => a.type === 'buy').every((a) => a.amount <= 0) && portfolio.activity.filter((a) => a.type === 'sell').every((a) => a.amount >= 0))
  const debts = await call('listDebts')
  console.log(`debts: ${count(debts, (d) => d.type)}, ${debts.filter((d) => d.apr !== null).length} with a rate`)
  check('rates are fractions', debts.some((d) => d.apr !== null) && debts.every((d) => d.apr === null || (d.apr > 0 && d.apr < 1)))
  const worth = await call('getNetWorth', { from: '2000-01-01' })
  const total = accounts.reduce((sum, a) => sum + a.balance, 0)
  check('net worth today is the sum of the accounts', worth.at(-1).net === total)
  console.log(`net worth history: ${worth.length} days`)
  for (const [method, input] of [['listRecurring'], ['getBudget', { period: 'month', start: dates.at(-1) }], ['getCashFlow', { from: dates[0], to: dates.at(-1) }], ['getTaxFacts', { year: Number(dates.at(-1).slice(0, 4)) }], ['getPlanSeed']]) {
    console.log(`${method} ${(await call(method, ...(input ? [input] : []))).ms} ms`)
  }

  const edited = all.rows[0]
  await call('updateTransactions', { ids: [edited.id], patch: { categoryId: 'gifts', notes: 'mine' } })
  const [second, shared] = await Promise.all([call('sync'), call('sync')])
  console.log(`second sync: added ${second.added}, modified ${second.modified}, removed ${second.removed}, errors ${second.errors.length}, ${second.ms} ms`)
  check('a second sync adds nothing', second.added === 0 && second.removed === 0 && second.errors.length === 0)
  check('two syncs at once share one run', JSON.stringify({ ...second, ms: 0 }) === JSON.stringify({ ...shared, ms: 0 }))
  const after = await call('listTransactions', {})
  check('the transactions are unchanged', after.total === all.total && after.rows.find((t) => t.id === edited.id)?.notes === 'mine')

  const token = Buffer.from('access-sandbox')
  check('no readable login is on disk', ['live.db', 'live.db-wal'].every((f) => { try { return !readFileSync(join(dataDir, f)).includes(token) } catch { return true } }))
  await call('removeConnection', connections[0].id)
  check('removing the bank clears its data', (await call('listAccounts')).length === 0 && (await call('listTransactions', {})).total === 0)
} finally {
  await app.close()
  rmSync(dataDir, { recursive: true, force: true })
}
if (failures.length) process.exit(1)
