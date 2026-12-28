/**
 * Checks that the app refreshes by itself: on opening, every 3 hours, sooner after trouble, and after unlocking.
 *   npm run build && node scripts/drive-refresh.mjs [--out=out]
 * The page's clock is moved forward, so this takes seconds. The bank is Plaid's sandbox one.
 */
import { mkdirSync } from 'node:fs'
import { _electron } from 'playwright'
import { sandboxFolder } from './sandbox-folder.mjs'

const folder = sandboxFolder('refresh', process.argv.find((a) => a.startsWith('--out='))?.slice(6) ?? 'out')
mkdirSync('.shots/refresh', { recursive: true })
let failed = 0
const check = (name, passed, detail = '') => { console.log(`${passed ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); if (!passed) failed++ }
const errors = []

async function open() {
  const app = await _electron.launch(folder.launch)
  const page = await app.firstWindow()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  await page.locator('.nav').waitFor()
  const call = async (method, ...input) => { const r = await page.evaluate(([m, i]) => window.desktop.call(m, i), [method, input]); if (!r.ok) throw new Error(r.message); return r.value }
  return { app, page, call }
}
const lastSync = async (call) => (await call('listConnections'))[0]?.lastSyncedAt
async function waitFor(what, limit = 30_000) { const end = Date.now() + limit; while (Date.now() < end) { if (await what()) return true; await new Promise((r) => setTimeout(r, 150)) } return false }

let running
try {
  running = await open()
  await running.call('setProfile', 'live')
  await running.call('connectSandboxBank')
  const connected = await lastSync(running.call)
  await running.app.close()

  running = await open()
  const { app, page, call } = running
  check('opening the app refreshes', await waitFor(async () => (await lastSync(call)) > connected))
  await page.evaluate(() => { location.hash = 'accounts' })
  await page.getByRole('heading', { name: 'Connected banks' }).waitFor()
  await page.getByText('Updated just now').waitFor()
  check('there is no sync button', await page.getByRole('button', { name: /sync/i }).count() === 0)
  await page.screenshot({ path: '.shots/refresh/accounts.png' })

  // Count the refreshes from here on, and let them fail on request.
  await app.evaluate(({ ipcMain }) => {
    globalThis.count = 0; globalThis.trouble = false
    const real = ipcMain._invokeHandlers.get('api')
    ipcMain._invokeHandlers.set('api', async (event, method, input) => {
      if (method === 'sync') { globalThis.count++; if (globalThis.trouble) return { ok: false, message: 'No internet.' } }
      return real(event, method, input)
    })
  })
  const count = () => app.evaluate(() => globalThis.count)
  await page.clock.install()
  await page.reload()
  await page.locator('.nav').waitFor()
  check('and once only', await waitFor(async () => await count() === 1) && await count() === 1)
  await page.getByText('Checking your banks').waitFor({ state: 'detached' })
  await page.clock.runFor('02:58:00')
  check('nothing more before 3 hours', await count() === 1)
  await app.evaluate(() => { globalThis.trouble = true })
  await page.clock.runFor('00:03:00')
  check('again after 3 hours', await waitFor(async () => await count() === 2))
  await page.getByText('No internet.').waitFor()
  await page.screenshot({ path: '.shots/refresh/trouble.png' })
  await app.evaluate(() => { globalThis.trouble = false })
  await page.clock.runFor('00:16:00')
  check('trouble is tried again after 15 minutes', await waitFor(async () => await count() === 3))
  await page.getByText('No internet.').waitFor({ state: 'detached' })

  await call('setPassword', { current: null, next: 'three plain words' })
  await call('lock').catch(() => {})
  await page.getByLabel('Password').waitFor()
  await page.clock.runFor('04:00:00')
  check('nothing runs while locked', await count() === 3)
  await page.getByLabel('Password').fill('three plain words')
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  check('unlocking refreshes', await waitFor(async () => await count() === 4))
  await waitFor(async () => !(await page.getByText('Checking your banks').isVisible()))
  await call('removeConnection', (await call('listConnections'))[0].id)
  check('no errors on screen', errors.length === 0, errors.join('; '))
} catch (error) { failed++; console.error(error) } finally { await running?.app.close().catch(() => {}); folder.remove() }
process.exit(failed ? 1 : 0)
