/**
 * Starts with no Plaid keys, enters the sandbox ones on the screen, and checks they are stored encrypted and still work after a restart.
 *   node scripts/drive-keys.mjs     (after npm run build, with sandbox keys in .env.sandbox)
 */
import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright'
import { sandboxFolder } from './sandbox-folder.mjs'

const folder = sandboxFolder('keys'), file = join(folder.dir, '.env'), text = readFileSync(file, 'utf8')
const value = (name) => new RegExp(`^\\s*${name}\\s*=\\s*["']?(.*?)["']?\\s*$`, 'm').exec(text)[1]
const clientId = value('PLAID_CLIENT_ID'), secret = value('PLAID_SECRET')
const shots = resolve('.shots/keys')
mkdirSync(shots, { recursive: true })
const readable = () => readdirSync(folder.dir, { recursive: true }).map((f) => join(folder.dir, String(f))).filter((f) => f !== file && statSync(f).isFile())
  .some((f) => { try { const bytes = readFileSync(f, 'latin1'); return bytes.includes(secret) || bytes.includes(clientId) } catch { return false } })
const ok = (name) => console.log(`ok    ${name}`)
let app, page
const errors = []
const open = async () => {
  app = await _electron.launch(folder.launch)
  page = await app.firstWindow()
  page.on('pageerror', (e) => errors.push(e.message))
  await page.evaluate(() => { location.hash = 'settings' })
  await page.locator('#plaid-keys').scrollIntoViewIfNeeded()
}
const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
const said = (pattern) => page.getByText(pattern).first().waitFor({ timeout: 20_000 })
try {
  rmSync(file)
  await open()
  await shot('empty')
  // Pictures never show a real key.
  await page.getByLabel('Client ID').fill('0123456789abcdef01234567')
  await page.getByLabel('Secret', { exact: false }).fill('not-the-secret')
  await page.getByRole('button', { name: 'Check and save' }).click()
  await said(/did not accept these keys/)
  await shot('refused')
  ok('wrong keys are refused and not saved')
  await page.getByLabel('Client ID').fill(clientId)
  await page.getByLabel('Secret', { exact: false }).fill(secret)
  await page.getByRole('button', { name: 'Check and save' }).click()
  await said('Saved and encrypted')
  await said(/for the sandbox/)
  await shot('saved')
  ok('right keys are saved, and recognized as sandbox ones')
  await app.close()
  assert(!readable())
  ok('nothing on disk shows them')

  rmSync(folder.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  mkdirSync(folder.dir)
  writeFileSync(file, text)
  await open()
  await said('Delete that file')
  await shot('moved')
  await page.getByRole('button', { name: 'Delete that file' }).click()
  await page.getByText('Delete that file').waitFor({ state: 'detached' })
  assert(!existsSync(file))
  await app.close()
  await open()
  await said('Saved and encrypted')
  ok('keys from an older version are moved over, and work without their file')
  assert.deepEqual(errors, [])
} finally {
  await app.close().catch(() => {})
  folder.remove()
}
