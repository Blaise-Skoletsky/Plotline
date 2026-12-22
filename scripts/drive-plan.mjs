/**
 * Drives the life plan in the built app: a home what-if shows its equity, one out of reach says so, and simulations run.
 *   node scripts/drive-plan.mjs [--out=out] [--dark] [--exe=<packaged Plotline.exe>]
 * Uses a new data folder each time, so it never touches the real one.
 */
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright'
import { sandboxFolder } from './sandbox-folder.mjs'

const out = process.argv.find((a) => a.startsWith('--out='))?.slice(6) ?? 'out'
const dark = process.argv.includes('--dark')
const shots = resolve('.shots', out, dark ? 'plan-dark' : 'plan')
mkdirSync(shots, { recursive: true })
const folder = sandboxFolder('plan', out)
const exe = process.argv.find((a) => a.startsWith('--exe='))?.slice(6)
const app = await _electron.launch(exe ? { ...folder.launch, args: [], executablePath: resolve(exe) } : folder.launch)
console.log(`      version ${await app.evaluate(({ app }) => `${app.getVersion()}, packaged ${app.isPackaged}`)}`)
const page = await app.firstWindow()
page.setDefaultTimeout(8000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1360, 1000))
await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' })
const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
const step = async (name, work) => { try { await work(); console.log(`ok    ${name}`) } catch (e) { await shot('failed'); console.log(`FAIL  ${name}`); throw e } }

try {
  await page.evaluate(() => { location.hash = 'plan' })
  await page.waitForTimeout(800)
  const editor = page.locator('.what-if-editor')
  await step('a home out of reach says so and can be moved', async () => {
    await page.getByRole('button', { name: 'Add a what-if' }).click()
    await page.getByRole('button', { name: 'Buy a home', exact: true }).click()
    await editor.getByText('so the home is not bought').waitFor()
    await page.locator('.what-if').getByText('so it does not happen').waitFor()
    await editor.getByText('so the home is not bought').scrollIntoViewIfNeeded()
    await shot('out-of-reach')
    await editor.getByRole('button', { name: /^Move it to/ }).click()
    await editor.getByText('so the home is not bought').waitFor({ state: 'detached' })
  })
  await step('a home what-if shows its equity', async () => {
    await editor.getByText('Your equity at the end of age').first().waitFor()
    await editor.evaluate((n) => n.scrollIntoView({ block: 'end' }))
    await shot('home')
  })
  await step('simulations run for the plan and every what-if', async () => {
    const panel = page.locator('.simulate')
    const start = Date.now()
    await panel.getByRole('button', { name: /^Run/ }).click()
    await panel.locator('.verdict').waitFor()
    console.log(`      took ${Date.now() - start} ms`)
    console.log(`      ${await panel.locator('.verdict').textContent()}`)
    assert(await panel.locator('tbody tr').count() >= 2)
    await panel.evaluate((n) => n.scrollIntoView({ block: 'end' }))
    await shot('simulation')
    await panel.getByRole('switch', { name: 'Markets' }).click()
    await panel.getByText('You changed something since this run').waitFor()
    await panel.locator('tbody tr').last().click()
    await panel.getByRole('button', { name: 'Run again' }).click()
    await panel.getByText('You changed something since this run').waitFor({ state: 'detached' })
    await panel.evaluate((n) => n.scrollIntoView({ block: 'end' }))
    await shot('simulation-no-markets')
  })
  assert.deepEqual(errors, [])
} finally {
  await app.close()
  folder.remove()
}
