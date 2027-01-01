/**
 * Drives the Reports page of a build with fresh demo data: filters, bars, rows, export, deposits and the way back.
 *   node scripts/drive-reports.mjs [--out=out]
 * Saves screenshots in both themes and two sizes to .shots/reports.
 */
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright'
import { sandboxFolder } from './sandbox-folder.mjs'

const out = process.argv.find((a) => a.startsWith('--out='))?.slice(6) ?? 'out'
const shots = resolve('.shots', 'reports')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
const folder = sandboxFolder('reports', out)
const app = await _electron.launch(folder.launch)
const page = await app.firstWindow()
page.setDefaultTimeout(8000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await app.evaluate(({ dialog }, dir) => { dialog.showSaveDialog = async (...a) => ({ canceled: false, filePath: `${dir}/${a.at(-1).defaultPath.split(/[\\/]/).at(-1)}` }) }, shots)
const size = (width, height) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(s.width, s.height), { width, height })
await size(1360, 880)

const call = (method, ...input) => page.evaluate(async ([m, i]) => { const r = await window.desktop.call(m, i); if (!r.ok) throw new Error(r.message); return r.value }, [method, input])
const open = async (route) => { await page.evaluate((r) => { location.hash = r }, route); await page.waitForTimeout(400) }
const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
const step = async (name, work) => { try { await work(); console.log(`ok    ${name}`) } catch (e) { await shot('failed'); console.log(`FAIL  ${name}`); throw e } }
const heading = (name) => page.getByRole('heading', { level: 1, name }).waitFor()
const dollars = (text) => Math.round(Number(text.replace(/[^0-9.-]/g, '')))
const hero = async () => dollars(await page.locator('.stat.hero .value').innerText())
const net = async () => Math.round(Number((await page.locator('.tx-totals span', { hasText: /spent|earned/ }).first().innerText()).replace(/[^0-9.-]/g, '')))
const filter = (name) => page.locator('.an-report-filters .tx-filter', { hasText: name })
const back = async () => { await page.getByRole('button', { name: 'Back to the report' }).click(); await heading('Reports'); await page.locator('.stat.hero').waitFor() }

try {
  await open('reports')
  await step('the page says what it covers and leaves out', async () => {
    await page.locator('.an-scope').getByText(/by month, grouped by category\. Leaves out .*transfers/).waitFor()
    await shot('light')
  })
  await step('a bar opens rows that add up to it', async () => {
    const label = await page.locator('.chart [role=button]').nth(2).getAttribute('aria-label')
    await page.locator('.chart [role=button]').nth(2).click()
    await heading('Transactions')
    await page.locator('.tx-filter', { hasText: 'Counted as spending' }).waitFor()
    await page.waitForTimeout(300)
    assert.equal(await net(), dollars(label.split('$')[1]), label)
    await shot('opened-from-bar')
    await back()
  })
  await step('filters change the chart and table, and survive the way there and back', async () => {
    const whole = await hero()
    await filter('Account').click()
    await page.locator('.pop-option', { hasText: 'Checking' }).first().locator('input').check()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
    const some = await hero()
    assert(some < whole, `${some} is less than ${whole}`)
    const row = page.locator('.table tbody tr').first(), total = dollars(await row.locator('td b').last().innerText())
    await row.click()
    await heading('Transactions')
    await page.waitForTimeout(300)
    assert.equal(await net(), total)
    await back()
    assert.equal(await hero(), some)
    await page.getByRole('button', { name: 'Home' }).click()
    await page.getByRole('button', { name: 'Reports' }).click()
    await page.locator('.stat.hero').waitFor()
    assert.equal(await hero(), some, 'and leaving by the menu')
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await page.waitForTimeout(300)
    assert.equal(await hero(), whole)
  })
  await step('a merchant row opens that merchant alone', async () => {
    await page.getByRole('group', { name: 'Group by' }).getByRole('button', { name: 'Merchant' }).click()
    await page.waitForTimeout(300)
    const row = page.locator('.table tbody tr').nth(3), name = await row.locator('button').innerText()
    await row.click()
    await heading('Transactions')
    await page.waitForTimeout(300)
    assert.deepEqual([...new Set(await page.locator('.tx-row .name').allTextContents())], [name])
    await back()
    await page.getByRole('group', { name: 'Group by' }).getByRole('button', { name: 'Category' }).click()
  })
  await step('the transfers left out can be opened', async () => {
    const link = page.locator('.an-scope .link').first(), said = parseInt(await link.innerText())
    await link.click()
    await heading('Transactions')
    await page.waitForTimeout(300)
    assert.equal(parseInt(await page.locator('.tx-totals b').first().innerText()), said)
    await back()
  })
  await step('hovering a bar shows what is in Other', async () => {
    await page.locator('.chart [role=button]').nth(1).hover()
    await page.locator('.an-rest').waitFor()
    await shot('hover')
    await page.mouse.move(5, 5)
  })
  await step('the chart, table and transactions can be saved', async () => {
    for (const name of ['Chart as a picture', 'Spending table', 'Spending transactions']) {
      await page.getByRole('button', { name: 'Export' }).click()
      if (name === 'Chart as a picture') await shot('export-menu')
      await page.getByRole('menuitem', { name }).click()
      await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
      await page.waitForTimeout(400)
      if (name === 'Chart as a picture') copyFileSync(join(shots, (await page.getByRole('status').filter({ hasText: 'Saved' }).getAttribute('title')).split(/[\\/]/).at(-1)), join(shots, 'export-spending.png'))
    }
    const table = readFileSync(join(shots, (await page.getByRole('status').filter({ hasText: 'Saved' }).getAttribute('title')).split(/[\\/]/).at(-1)), 'utf8')
    assert(table.split('\n').length > 50)
  })
  await step('deposits can be counted as income, once or always', async () => {
    await page.getByRole('group', { name: 'Report' }).getByRole('button', { name: 'Income' }).click()
    await page.waitForTimeout(300)
    const before = await hero()
    await page.getByRole('button', { name: /^Review/ }).click()
    const dialog = page.locator('dialog[open]')
    const sam = dialog.locator('.an-deposit', { hasText: 'Sam Rivera' }).first(), mobile = dialog.locator('.an-deposit', { hasText: 'Mobile deposit' })
    await shot('deposits')
    await sam.getByRole('button', { name: 'Transfer', exact: true }).click()
    await mobile.first().getByRole('button', { name: 'Income', exact: true }).click()
    await mobile.first().getByRole('button', { name: 'Always do this for deposits from Mobile deposit' }).click()
    await mobile.first().getByText('Rule saved').waitFor()
    await mobile.nth(1).getByText('Set by your rule').waitFor()
    await shot('deposits-decided')
    const count = await mobile.count()
    await dialog.getByRole('button', { name: 'Done' }).click()
    await page.waitForTimeout(300)
    assert.equal(await hero(), before + count * 125)
    await shot('income')
    await open('rules')
    await page.getByText(/If the name is Mobile deposit and it is money in, set the category to Other income/).waitFor()
  })
  await step('the category panel separates Plaid from a guess', async () => {
    await open('transactions?counted=expense')
    await page.locator('.tx-row').nth(4).click()
    await page.locator('dialog[open]').getByText('Plaid said').waitFor()
    await shot('category-panel')
    await page.keyboard.press('Escape')
  })
  await step('two years redraw within 200 ms of a filter', async () => {
    const now = new Date(), from = `${now.getFullYear() - 2}-12-01`, to = now.toISOString().slice(0, 10)
    await open(`reports?by=merchant&from=${from}&to=${to}`)
    await page.locator('.stat.hero').waitFor()
    const took = await page.evaluate(async () => {
      const group = document.querySelector('[aria-label="Group by"] button'), scope = () => document.querySelector('.an-scope').textContent
      const was = scope(), began = performance.now()
      group.click()
      while (scope() === was) await new Promise(requestAnimationFrame)
      return performance.now() - began
    })
    console.log(`      ${Math.round(took)} ms`)
    assert(took < 200)
    await shot('two-years')
  })
  await step('both amount limits and both dates fit their popover, and "At most" filters', async () => {
    for (const [w, h] of [[2560, 1360], [940, 620]]) {
      await size(w, h)
      await open('reports?view=spending')
      for (const name of ['Amount', 'Last 6 months']) {
        await page.locator('.tx-filter', { hasText: name }).click()
        const cut = await page.locator('.pop').evaluate((pop) => { const b = pop.getBoundingClientRect(); return [...pop.querySelectorAll('.field')].filter((f) => [f, ...f.querySelectorAll('.label, input')].some((n) => n.getBoundingClientRect().right > b.right - 8)).length })
        assert.equal(cut, 0, `${name} at ${w}`)
        await page.keyboard.press('Escape')
      }
    }
    const before = await page.locator('.stat.hero .value').textContent()
    await page.locator('.tx-filter', { hasText: 'Amount' }).click()
    await page.getByLabel('At most').fill('50')
    await page.getByLabel('At most').press('Tab')
    await page.locator('.tx-filter', { hasText: 'Under $50' }).waitFor()
    await page.waitForFunction((was) => document.querySelector('.stat.hero .value').textContent !== was, before)
  })
  await step('money flow uses a large window, and hovering lists the smaller categories', async () => {
    await size(2560, 1360)
    await open('reports?view=flow&max=')
    await page.locator('.an-sankey svg').waitFor()
    const seen = await page.locator('.an-sankey').evaluate((n) => ({ width: n.clientWidth, text: parseFloat(getComputedStyle(n.querySelector('text')).fontSize) }))
    assert(seen.width > 1700 && seen.text === 16, JSON.stringify(seen))
    await page.locator('.an-sankey g', { hasText: '2 smaller' }).first().hover()
    assert.equal(await page.locator('.an-sankey .an-rest .l').count(), 2)
    await shot('flow-large')
  })
  await step('nothing overlaps in the smallest window, in either theme', async () => {
    await size(940, 620)
    for (const [name, route] of [['small', 'reports?view=spending&by=category&range=twelve'], ['small-weeks', 'reports?view=spending&range=last'], ['small-flow', 'reports?view=flow'], ['small-two-years', `reports?from=2025-01-01&to=2026-12-20`]]) for (const theme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: theme })
      await open(route)
      await page.locator('.chart svg').waitFor()
      const clash = await page.evaluate(() => {
        const boxes = [...document.querySelectorAll('.chart svg text')].map((t) => ({ text: t.textContent, ...t.getBoundingClientRect().toJSON() }))
        return boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.left < b.right && b.left < a.right && a.top + 3 < b.bottom - 3 && b.top + 3 < a.bottom - 3).map((b) => `${a.text} and ${b.text}`))
      })
      await page.screenshot({ path: join(shots, `${name}-${theme}.png`) })
      assert.deepEqual(clash, [], name)
      assert(await page.evaluate(() => document.querySelector('.page').scrollWidth <= document.querySelector('.page').clientWidth), `${name} fits`)
    }
    await size(1360, 880)
    await open('reports?view=flow')
    await shot('flow-dark')
    await page.getByRole('button', { name: 'Export' }).click()
    await page.getByRole('menuitem', { name: 'Chart as a picture' }).click()
    await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
  })
} catch (error) { errors.push(error.message); console.error(error.message) } finally { await app.close(); folder.remove() }
if (errors.length) { console.error([...new Set(errors)].join('\n')); process.exit(1) }
