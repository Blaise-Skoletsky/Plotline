/**
 * Drives the budgeting and analysis pages of a build with fresh demo data and checks what the screen says.
 *   node scripts/check-analysis.mjs [--out=out-analysis]
 */
import { join } from 'node:path'
import { _electron } from 'playwright'
import { sandboxFolder } from './sandbox-folder.mjs'

const out = process.argv.find((a) => a.startsWith('--out='))?.slice(6) ?? 'out-analysis'
const folder = sandboxFolder('check', out)
const data = folder.dir
const app = await _electron.launch(folder.launch)
const page = await app.firstWindow()
page.setDefaultTimeout(8000)
const errors = []
page.on('pageerror', (e) => errors.push(`page error: ${e.message}`))
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`) })
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); if (!ok) errors.push(name) }
const open = async (route, title) => { await page.evaluate((r) => { location.hash = r }, route); await page.getByRole('heading', { level: 1, name: title }).waitFor(); await page.locator('.panel').first().waitFor() }
const cents = (text) => Math.round(Number(text.replace(/[^0-9.-]/g, '')) * 100)
const call = (method, ...input) => page.evaluate(([m, i]) => window.desktop.call(m, i).then((r) => r.value), [method, input])
const hero = () => page.locator('.stat.hero .value').first().innerText()

try {
  const now = new Date(), month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const end = `${month}-${String(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()).padStart(2, '0')}`

  await open('cashflow', 'Cash flow')
  const facts = await page.locator('.an-facts dd').allInnerTexts()
  const spending = facts[1].split('\n')[0]
  await open('reports', 'Reports')
  await page.getByRole('button', { name: 'Last 6 months' }).click()
  await page.getByRole('button', { name: 'This month' }).click()
  await page.waitForFunction((s) => document.querySelector('.stat.hero .value')?.textContent === s, spending).catch(() => {})
  check('reports and cash flow agree on spending this month', (await hero()) === spending, `${await hero()} and ${spending}`)
  await open('budget', 'Budget')
  const spent = await page.locator('.an-pace b').first().innerText()
  check('budget agrees with them', spent === spending, spent)
  const [incomeRow, spendingRow] = await page.locator('.an-budget-table tr.section').allInnerTexts()
  check('income and expenditures have their own totals', /^Income[^]*received[^]*expected/.test(incomeRow) && spendingRow.startsWith('Expenditures') && spendingRow.includes(spending), `${incomeRow}, ${spendingRow}`.replace(/\s+/g, ' '))
  const groupTotals = await page.locator('.an-budget-table tr.group').evaluateAll((rows) => rows.map((r) => Number(r.cells[1].innerText.replace(/[^\d.-]/g, ''))))
  check('the groups add up to all spending', Math.abs(groupTotals.reduce((a, b) => a + b, 0) * 100 - cents(spending)) <= groupTotals.length * 100)
  const flow = await call('getCashFlow', { from: `${month}-01`, to: end })
  check('and with the data', Math.round(flow.months[0].expenses / 100) * 100 === cents(spending))

  const button = page.locator('.an-amount-btn:not(.unset)').nth(1)
  const label = (await button.getAttribute('aria-label')).split(',')[0]
  const leftToSpend = () => page.locator('.panel:has(.an-pace) .stat .value').innerText()
  const before = cents(await button.innerText()), leftBefore = cents(await leftToSpend())
  await button.click()
  await page.keyboard.type(String(before / 100 + 100))
  await page.keyboard.press('Enter')
  await page.locator('.an-editor').waitFor({ state: 'detached' })
  const edited = page.getByRole('button', { name: label })
  check('a budget changes in place', cents(await edited.innerText()) === before + 10_000, `${label}: ${await edited.innerText()}`)
  check('focus returns to the amount', await edited.evaluate((n) => n === document.activeElement))
  const leftAfter = cents(await leftToSpend())
  check('left to spend follows', Math.abs(Math.abs(leftAfter - leftBefore) - 10_000) <= 100 || /Income/.test(label), `${leftBefore / 100} to ${leftAfter / 100}`)
  await edited.click(); await page.keyboard.type('5'); await page.keyboard.press('Escape')
  check('escape keeps the old amount', cents(await edited.innerText()) === before + 10_000)

  const shares = () => page.locator('.an-shares > div').first().locator('b').allInnerTexts()
  const [budgeted, unbudgeted] = (await shares()).map((t) => cents(t.split(' ')[0])), income = cents(await hero())
  check('budgeted and left to budget add up to the income', Math.abs(budgeted + unbudgeted - income) <= 100, `${budgeted / 100} + ${unbudgeted / 100} = ${income / 100}`)
  await edited.click(); await page.keyboard.type(String((before + 10_000 + unbudgeted) / 100 + 500)); await page.keyboard.press('Enter')
  const refusal = page.locator('.an-budget-help [role=alert]')
  await refusal.waitFor()
  check('a budget past the income is refused', /leaves room for/.test(await refusal.innerText()), await refusal.innerText())
  if (process.env.BUDGET_SHOTS) await page.screenshot({ path: `${process.env.BUDGET_SHOTS}/refused.png` })
  await page.keyboard.press('Escape')
  const pay = page.getByRole('button', { name: /^Budget for Paychecks/ })
  await pay.click(); await page.keyboard.type('4000'); await page.keyboard.press('Enter')
  await page.locator('.an-editor').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Next month' }).click()
  await page.getByText('Expected', { exact: true }).waitFor()
  check('less income than budgets is pointed out', /more than your income/.test((await shares())[1]), (await shares())[1])
  if (process.env.BUDGET_SHOTS) await page.screenshot({ path: `${process.env.BUDGET_SHOTS}/over.png` })

  await page.evaluate(() => { location.hash = 'cashflow' })
  await page.locator('button.hbar').first().click()
  await page.getByRole('heading', { level: 1, name: 'Transactions' }).waitFor()
  check('a cash flow bar opens its transactions', /categoryId=.+from=.+to=/.test(await page.evaluate(() => location.hash)))

  await open('cashflow', 'Cash flow')
  await page.getByRole('button', { name: 'Group' }).click()
  await page.locator('button.hbar').nth(1).click()
  await page.getByRole('heading', { level: 1, name: 'Transactions' }).waitFor()
  await page.waitForTimeout(600)
  check('a group opens the transactions of all its categories', !(await page.getByText('No transactions match').isVisible()))

  await open('goals', 'Goals')
  await page.getByRole('button', { name: 'New goal' }).first().click()
  await page.getByLabel('Name').fill('Sailing course')
  await page.getByLabel('Target').fill('1200')
  await page.getByLabel('Put in each month').fill('100')
  await page.getByLabel('Saved so far', { exact: true }).fill('200')
  await page.getByRole('button', { name: 'Create goal' }).click()
  const card = page.locator('.an-goal', { hasText: 'Sailing course' })
  await card.waitFor()
  const finish = new Date(now.getFullYear(), now.getMonth() + 10, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  check('a new goal shows its finish month', (await card.innerText()).includes(`Finishes ${finish}`), finish)
  await card.getByRole('button', { name: /Edit/ }).click()
  await page.getByRole('button', { name: 'Delete goal' }).click()
  await page.getByRole('button', { name: 'Delete for good' }).click()
  await card.waitFor({ state: 'detached' })
  check('a goal can be deleted', true)

  await open('debts', 'Debts')
  const free = page.getByTestId('debt-free').locator('.value'), saved = page.getByTestId('interest-saved').locator('.value')
  const extra = page.getByLabel('Extra each month').first()
  await extra.fill('0'); await page.waitForTimeout(150)
  const slow = [await free.innerText(), cents(await saved.innerText())]
  await extra.fill('500'); await page.waitForTimeout(150)
  const fast = [await free.innerText(), cents(await saved.innerText())]
  check('more extra finishes sooner and saves more', Date.parse(`1 ${fast[0]}`) < Date.parse(`1 ${slow[0]}`) && fast[1] > slow[1], `${slow} then ${fast}`)

  await open('investments', 'Investments')
  await page.locator('.an-holdings-table tbody tr').first().click()
  await page.locator('dialog.drawer').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('dialog.drawer').waitFor({ state: 'detached' })
  check('a holding opens and closes', true)
} catch (error) { errors.push(error.message); console.error(error.message) } finally { await app.close(); folder.remove() }
if (errors.length) { console.error([...new Set(errors)].join('\n')); process.exit(1) }
