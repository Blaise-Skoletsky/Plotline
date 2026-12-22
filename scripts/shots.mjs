/**
 * Drives the built app and saves a screenshot per page.
 *   node scripts/shots.mjs [--out=out] [--dark] [--size=1360x880] [--data=<dir>] page page?param=1 ...
 * Uses its own data folder, so it never touches the real one. Prints page errors and exits 1 if there are any.
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright'
import { sandboxFolder } from './sandbox-folder.mjs'

const args = process.argv.slice(2)
const flag = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=') ?? fallback
const out = flag('out', 'out')
const [width, height] = flag('size', '1360x880').split('x').map(Number)
const dark = args.includes('--dark')
const all = ['home', 'plan', 'accounts', 'transactions', 'cashflow', 'reports', 'budget', 'recurring', 'goals', 'investments', 'debts', 'taxes', 'rules', 'settings']
const chosen = args.filter((a) => !a.startsWith('--'))
const shots = resolve('.shots', out)
mkdirSync(shots, { recursive: true })

const folder = sandboxFolder('shots', out)
const app = await _electron.launch({ ...folder.launch, env: { ...process.env, APP_DATA_DIR: resolve(flag('data', join('.shots', out, 'data'))) } })
const page = await app.firstWindow()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size.width, size.height), { width, height })
await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' })
for (const route of chosen.length ? chosen : all) {
  await page.evaluate((r) => { location.hash = r }, route)
  await page.waitForTimeout(600)
  const file = join(shots, `${route.replace(/\W+/g, '-')}${dark ? '-dark' : ''}.png`)
  await page.screenshot({ path: file })
  console.log(file)
}
await app.close()
folder.remove()
if (errors.length) { console.error([...new Set(errors)].join('\n')); process.exit(1) }
