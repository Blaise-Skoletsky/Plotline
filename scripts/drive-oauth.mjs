/**
 * Connects a sandbox bank that signs in on its own page (OAuth), through Plaid's real browser page.
 * Uses a throwaway data folder. No login is typed: Plaid's sandbox bank page accepts blank fields.
 *   node scripts/drive-oauth.mjs     (after npm run build, with sandbox keys in .env.sandbox)
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, chromium } from 'playwright'
import { sandboxFolder } from './sandbox-folder.mjs'

const BANK = 'Chase'
const folder = sandboxFolder('oauth')
const data = folder.dir
const shots = resolve('.shots/oauth')
mkdirSync(shots, { recursive: true })
const app = await _electron.launch(folder.launch)
// Your installed Chrome, with an empty profile of its own.
let browser
try {
  browser = await chromium.launch({ channel: 'chrome' })
  // Catch the sign-in page here instead of opening it in the owner's browser.
  await app.evaluate(({ shell }) => { shell.openExternal = async (url) => { globalThis.openedUrl = url } })
  const page = await app.firstWindow()
  await page.evaluate(() => { location.hash = 'accounts' })
  await page.getByRole('button', { name: 'Connect a bank' }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: /^(Switch to my data|Open Plaid)/ }).click()
  let url
  for (let i = 0; i < 60 && !url; i++) { await page.waitForTimeout(500); url = await app.evaluate(() => globalThis.openedUrl) }
  if (!url) throw new Error('The app never opened a sign-in page')
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 } })
  await (await context.newPage()).goto(url)

  const done = page.getByRole('dialog').getByRole('button', { name: 'See accounts' })
  let last = ''
  let picked = false
  for (let step = 0; step < 40 && !(await done.isVisible()); step++) {
    await page.waitForTimeout(800)
    const tab = context.pages().at(-1)
    if (!tab) continue
    const text = (await Promise.all(tab.frames().map((f) => f.locator('body').innerText({ timeout: 1000 }).catch(() => '')))).join(' ').replace(/\s+/g, ' ').trim()
    const buttons = []
    for (const f of tab.frames()) for (const b of await f.getByRole('button').all().catch(() => [])) {
      if (await b.isVisible().catch(() => false)) buttons.push({ b, name: ((await b.innerText().catch(() => '')) || (await b.getAttribute('aria-label').catch(() => '')) || '').replace(/\s+/g, ' ').trim(), on: await b.isEnabled().catch(() => false) })
    }
    const seen = `${new URL(tab.url()).host} tabs=${context.pages().length} | ${text.slice(0, 260)} | ${buttons.map((x) => x.name + (x.on ? '' : ' (off)')).join(' / ').slice(0, 260)}`
    if (seen !== last) { console.log(`${step}: ${seen}`); await tab.screenshot({ path: join(shots, `${step}.png`) }).catch(() => {}) }
    last = seen
    if (/safe to close the browser/i.test(text)) break
    if (/captcha|not a robot/i.test(text)) throw new Error('Plaid asked for a robot check')
    const bank = picked ? undefined : buttons.find((x) => x.name === `Select ${BANK}`)
    if (bank) { picked = await bank.b.click({ timeout: 3000 }).then(() => true, () => false); continue }
    for (const f of tab.frames()) for (const box of await f.getByRole('checkbox').all().catch(() => [])) await box.check({ timeout: 200 }).catch(() => {})
    const next = [/^no, go back/i, /without phone|as guest/i, /finish without saving|no thanks|skip/i, /^(continue|sign in|log in|submit|connect|allow|agree|confirm|done|finish|get started|get code|next|verify|share data)/i]
      .map((want) => buttons.find((x) => x.on && want.test(x.name))).find(Boolean)
    if (next) await next.b.click({ timeout: 3000 }).catch(() => {})
  }
  await context.pages().at(-1)?.screenshot({ path: join(shots, 'end.png') }).catch(() => {})
  // Plaid takes a while to gather a new bank's history.
  const finished = performance.now()
  await done.waitFor({ timeout: 100_000 }).finally(() => page.screenshot({ path: join(shots, 'app.png') }))
  console.log(`the app showed the bank ${((performance.now() - finished) / 1000).toFixed(0)} s after the sign-in ended`)
  const call = (method, ...input) => page.evaluate(async ([m, i]) => (await window.desktop.call(m, i)).value, [method, input])
  const [connection] = await call('listConnections')
  const accounts = await call('listAccounts')
  const { total } = await call('listTransactions', {})
  assert.equal(connection.status.type, 'ok')
  assert.ok(accounts.length > 0 && total > 0)
  assert.ok(existsSync(join(data, 'sandbox.db')))
  assert.ok(!readdirSync(data).filter((f) => f.startsWith('sandbox.db')).some((f) => readFileSync(join(data, f)).includes('access-sandbox-')), 'the saved login is readable')
  console.log(`ok: signed in on the bank's own page. ${connection.institution}, ${accounts.length} accounts, ${total} transactions. The saved login is encrypted.`)
} finally {
  await browser?.close()
  await app.close()
  folder.remove()
}
