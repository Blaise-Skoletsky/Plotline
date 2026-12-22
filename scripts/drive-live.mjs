/**
 * Goes from the demo to a real sandbox bank through the screen, then saves a screenshot of every page.
 *   node scripts/drive-live.mjs     (after npm run build, with sandbox keys in .env)
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright'

const data = mkdtempSync(join(tmpdir(), 'plotline-ui-'))
const shots = resolve('.shots/live')
mkdirSync(shots, { recursive: true })
const app = await _electron.launch({ args: ['out/main/index.js'], env: { ...process.env, APP_DATA_DIR: data } })
const errors = []
try {
  const page = await app.firstWindow()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
  await page.evaluate(() => { location.hash = 'accounts' })
  await page.getByRole('button', { name: 'Connect a bank' }).first().click()
  await shot('0-connect')
  await page.getByRole('button', { name: 'Add a test bank' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'See accounts' }).waitFor({ timeout: 120_000 })
  await shot('1-connected')
  await page.getByRole('dialog').getByRole('button', { name: 'See accounts' }).click()
  for (const route of ['home', 'plan', 'accounts', 'transactions', 'cashflow', 'reports', 'budget', 'recurring', 'goals', 'investments', 'debts', 'taxes', 'rules', 'settings']) {
    await page.evaluate((r) => { location.hash = r }, route)
    await page.waitForTimeout(600)
    await shot(route)
    if (route !== 'plan') continue
    await page.getByLabel('How old are you?').fill('29')
    await page.getByLabel('What do you earn a year').fill('95000')
    await page.getByRole('button', { name: 'Draw my plan' }).click()
    await page.getByText('What if').first().waitFor()
    await page.waitForTimeout(600)
    await shot('plan-drawn')
  }
} finally {
  await app.close()
  rmSync(data, { recursive: true, force: true })
}
console.log(errors.length ? [...new Set(errors)].join('\n') : 'No page errors')
