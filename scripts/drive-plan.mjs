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
    // The demo moves with today's date, so which price is out of reach now but not later is found by trying.
    const move = editor.getByRole('button', { name: /^Move it to/ })
    await editor.getByRole('switch', { name: 'Buy a home' }).click()
    for (let price = 800_000; price <= 1_400_000 && !await move.isVisible(); price += 25_000) { await editor.getByLabel(/^Price/).fill(String(price)); await page.waitForTimeout(150) }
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
  await step('pointing at a yearly chart reads it, and only a click changes the age', async () => {
    const card = page.locator('.flow-card').first(), age = page.locator('.year-pick b'), before = await age.textContent()
    await card.scrollIntoViewIfNeeded()
    const box = await card.locator('svg').boundingBox()
    await page.mouse.move(box.x + box.width * .3, box.y + box.height / 2)
    await card.locator('.reading').waitFor()
    assert.equal(await age.textContent(), before)
    await shot('hover')
    await page.mouse.click(box.x + box.width * .3, box.y + box.height / 2)
    assert.notEqual(await age.textContent(), before)
  })
  await step('a slim chart takes over once the big one is gone, without moving the page', async () => {
    const pinned = page.locator('.plan-pinned > div'), at = (selector) => page.locator(selector).evaluate((n) => n.offsetTop)
    const salary = page.getByLabel('Salary slider')
    await page.locator('.plan-head').evaluate((n) => n.scrollIntoView())
    const before = await at('.plan-body >> nth=0')
    await pinned.waitFor({ state: 'hidden' })
    await salary.evaluate((n) => n.scrollIntoView({ block: 'center' }))
    await page.locator('.more').first().evaluate((n) => n.scrollIntoView({ block: 'center' }))
    await pinned.waitFor({ state: 'visible' })
    assert.equal(await at('.plan-body >> nth=0'), before)
    await shot('pinned')
  })
  assert.deepEqual(errors, [])
} finally {
  await app.close()
  folder.remove()
}
