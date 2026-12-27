/**
 * Drives the password, backup and delete screens of a build on made-up data, and checks that nothing readable is on disk.
 *   node scripts/drive-security.mjs [--out=out] [--exe=release/win-unpacked/Plotline.exe] [--data=<folder made by an older version, copied first>]
 * An installed build has no debugger, so --exe talks to it over the remote debugging port instead.
 */
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, chromium } from 'playwright'
import { sandboxFolder } from './sandbox-folder.mjs'

const flag = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=')
const exe = flag('exe'), older = flag('data')
const folder = sandboxFolder('security', flag('out') ?? 'out')
if (older) cpSync(resolve(older), folder.dir, { recursive: true })
mkdirSync('.shots/security', { recursive: true })
let failed = 0
const check = (name, passed, detail = '') => { console.log(`${passed ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); if (!passed) failed++ }
const PASSWORD = 'three plain words'

let stop, errors = []
async function open() {
  let page
  if (exe) {
    const port = 9000 + Math.floor(Math.random() * 900)
    const child = spawn(resolve(exe), [`--remote-debugging-port=${port}`], { cwd: folder.dir, env: folder.launch.env, stdio: 'ignore' })
    let browser
    for (let i = 0; i < 60 && !browser; i++) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`) } catch { await new Promise((r) => setTimeout(r, 250)) } }
    while (!(page = browser.contexts()[0].pages()[0])) await new Promise((r) => setTimeout(r, 100))
    stop = async () => { const gone = new Promise((r) => child.once('exit', r)); await page.close().catch(() => {}); const slow = setTimeout(() => child.kill(), 8000); await gone; clearTimeout(slow) }
  } else {
    const app = await _electron.launch(folder.launch)
    page = await app.firstWindow()
    stop = () => app.close()
  }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  return page
}
const caller = (page) => async (method, ...input) => { const r = await page.evaluate(([m, i]) => window.desktop.call(m, i), [method, input]); if (!r.ok) throw new Error(r.message); return r.value }
/** Every file in the folder, or only the ones the app itself writes. Chromium keeps a few databases of its own there, with nothing of the owner's in them. */
const bytes = (ours) => readdirSync(folder.dir, { recursive: true }).map(String).filter((f) => !/^(\.env|expected\.json)$/.test(f) && (!ours || /^(live|sandbox|demo)\.db|^settings|^data\.key/.test(f)) && statSync(join(folder.dir, f)).isFile())
  .map((f) => { try { return readFileSync(join(folder.dir, f), 'latin1') } catch { return '' } }).join('')

try {
  const before = older ? JSON.parse(readFileSync(join(folder.dir, 'expected.json'), 'utf8')) : null
  let page = await open(), call = caller(page)
  await page.locator('.nav').waitFor()
  if (before) {
    const total = async () => ({ accounts: (await call('listAccounts')).map((a) => [a.name, a.balance]), transactions: (await call('listTransactions', {})).total, settings: await call('getSettings') })
    check('an older version\'s data is all there', JSON.stringify(await total()) === JSON.stringify(before))
    const report = await call('sync')
    check('its bank still syncs', report.connections === 1 && report.errors.length === 0, JSON.stringify(report))
    check('the readable settings file is gone', !existsSync(join(folder.dir, 'settings.json')))
  } else {
    await call('setProfile', 'live')
    await call('addManualAccount', { name: 'Marmalade savings', kind: 'cash', subtype: 'savings', balance: 123_456 })
  }
  await page.evaluate(() => { location.reload() }).catch(() => {})
  const readable = [...['SQLite format', 'CREATE TABLE'].filter((s) => bytes(true).includes(s)), ...['Marmalade', 'Platypus', 'grossSalary', 'access-sandbox'].filter((s) => bytes(false).includes(s))]
  check('nothing on disk can be read', readable.length === 0, readable.join())
  const outside = await page.evaluate(() => fetch('https://example.com').then(() => 'reached', () => 'blocked')).catch(() => 'blocked')
  check('the screen cannot reach the internet', outside === 'blocked')
  errors = errors.filter((e) => !/Content Security Policy|example\.com/.test(e))

  await page.evaluate(() => { location.hash = 'settings' })
  await page.getByRole('button', { name: 'Set a password' }).click()
  await page.getByLabel('New password').fill(PASSWORD)
  await page.getByLabel('Type it again').fill('something else')
  check('two different passwords are refused', await page.getByRole('button', { name: 'Save password' }).isDisabled())
  await page.getByLabel('Type it again').fill(PASSWORD)
  await page.screenshot({ path: '.shots/security/password.png' })
  await page.getByRole('button', { name: 'Save password' }).click()
  await page.getByText('The password is set.').waitFor()
  await page.screenshot({ path: '.shots/security/settings.png', fullPage: true })
  await page.locator('.page').evaluate((n) => { n.scrollTop = n.scrollHeight })
  await page.screenshot({ path: '.shots/security/settings-end.png' })
  await page.getByRole('button', { name: 'Lock now' }).click()
  await page.getByLabel('Password').waitFor()
  check('locking shows only the password box', !(await page.locator('.nav').isVisible()))
  check('and data requests are refused', await call('listAccounts').then(() => false, (e) => /locked/.test(e.message)))
  await page.screenshot({ path: '.shots/security/locked.png' })
  await stop()

  page = await open(); call = caller(page)
  await page.getByLabel('Password').fill('not the password')
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await page.getByText('That password is not right.').waitFor()
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await page.locator('.nav').waitFor()
  check('the right password opens it after a restart', (await call('listAccounts')).length > 0)

  await page.evaluate(() => { location.hash = 'settings' })
  await page.getByRole('button', { name: 'Delete everything' }).click()
  await page.getByLabel('Type DELETE to confirm').fill('DELETE')
  await page.getByRole('dialog').getByRole('button', { name: 'Delete everything' }).click()
  await page.getByText('Everything is deleted.').waitFor({ timeout: 30_000 })
  await call('setProfile', 'live')
  check('deleting leaves no accounts and no password', (await call('listAccounts')).length === 0 && !(await call('getSecurity')).hasPassword)
  check('no errors on screen', errors.length === 0, errors.join('; '))
} catch (error) { failed++; console.error(error) } finally { await stop?.().catch(() => {}); folder.remove() }
process.exit(failed ? 1 : 0)
