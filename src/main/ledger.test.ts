import { beforeEach, describe, expect, it } from 'vitest'
import type { RuleDraft, Transaction } from '@shared/types'
import { allocation, fitting } from '@shared/budget'
import { newPlan, project } from '@shared/project'
import type { Core } from './core'
import { account, FakePlaid, purchase, start, type Harness } from './testing/harness'

/** Live-profile core with one checking account kept by hand. */
async function withChecking(today?: string): Promise<Harness & { checking: string }> {
  const harness = start({ today })
  await harness.core.addManualAccount({ name: 'Checking', kind: 'cash', subtype: 'checking', balance: 500_000 })
  return Object.assign(harness, { checking: (await harness.core.listAccounts())[0]!.id })
}
const rows = async (core: Core): Promise<Transaction[]> => (await core.listTransactions({})).rows
const byId = async (core: Core, id: string): Promise<Transaction | undefined> => (await rows(core)).find((t) => t.id === id)
const categorize = (merchant: string, categoryId: string): RuleDraft => ({ conditions: [{ field: 'merchant', op: 'contains', value: merchant }], actions: [{ type: 'category', categoryId }] })

describe('categories and rules', () => {
  let core: Core
  let plaid: FakePlaid
  beforeEach(async () => {
    plaid = new FakePlaid()
    plaid.pages.set('', { next_cursor: 'c1', added: [
      purchase('a', 40, 'Target'), purchase('b', 250, 'Target'),
      purchase('c', 12, 'Corner Cafe', { personal_finance_category: null }), purchase('d', 60, 'Mystery', { personal_finance_category: null })
    ] })
    core = start({ fetch: plaid.fetch }).core
    await core.connectSandboxBank()
  })

  it('uses Plaid, then the merchant name, then gives up', async () => {
    expect((await rows(core)).map((t) => [t.id, t.categoryId, t.categorySource]).sort()).toEqual([
      ['a', 'shopping', 'plaid'], ['b', 'shopping', 'plaid'], ['c', 'coffee', 'plaid'], ['d', 'uncategorized', 'plaid']
    ])
  })

  it('reads bank text by whole words, and keeps bills paid automatically as spending', async () => {
    const other = { personal_finance_category: { primary: 'TRANSFER_OUT', detailed: 'TRANSFER_OUT_OTHER_TRANSFER_OUT' } }
    plaid.pages.set('c1', { next_cursor: 'c2', added: [
      purchase('bank', 500, 'First National Bank', other), purchase('hoa', 300, 'Neighborhood Association', { personal_finance_category: null }), purchase('phone', 40, 'Verizon Prepay', other),
      purchase('geico', 120, 'Geico Autopay', other), purchase('card', 900, 'Amex Autopay', other), purchase('irs', 700, 'IRS USATAXPYMT', other), purchase('atm', 60, 'ATM Withdrawal', other)
    ] })
    await core.sync()
    const found = Object.fromEntries((await rows(core)).map((t) => [t.id, t.categoryId]))
    expect(found).toMatchObject({ bank: 'transfer', hoa: 'uncategorized', phone: 'phone', geico: 'insurance', card: 'credit-card-payment', irs: 'taxes', atm: 'cash' })
  })

  it('applies a rule to history, except where the owner chose', async () => {
    await core.updateTransactions({ ids: ['a'], patch: { categoryId: 'gifts' } })
    expect((await core.previewRule(categorize('target', 'groceries'))).matches).toBe(2)
    expect(await core.saveRule(categorize('target', 'groceries'))).toEqual({ changed: 1 })
    expect(await byId(core, 'a')).toMatchObject({ categoryId: 'gifts', categorySource: 'user' })
    expect(await byId(core, 'b')).toMatchObject({ categoryId: 'groceries', categorySource: 'rule' })
  })

  it('lets a new rule win over older ones, and an edited rule keep its place', async () => {
    await core.saveRule(categorize('target', 'groceries'))
    expect(await core.saveRule(categorize('target', 'electronics'))).toEqual({ changed: 2 })
    expect(await byId(core, 'a')).toMatchObject({ categoryId: 'electronics' })
    const [newest, oldest] = await core.listRules()
    await core.saveRule({ ...categorize('target', 'clothing'), id: oldest!.id })
    expect((await core.listRules()).map((r) => r.id)).toEqual([newest!.id, oldest!.id])
    expect(await byId(core, 'a')).toMatchObject({ categoryId: 'electronics' })
    await core.reorderRules([oldest!.id, newest!.id])
    expect(await byId(core, 'a')).toMatchObject({ categoryId: 'clothing' })
    await core.deleteRule(oldest!.id)
    await core.deleteRule(newest!.id)
    expect(await byId(core, 'a')).toMatchObject({ categoryId: 'shopping', categorySource: 'plaid' })
  })

  it('requires every condition, and can rename, tag and exclude', async () => {
    await core.saveRule({
      conditions: [{ field: 'merchant', op: 'equals', value: 'Target' }, { field: 'amount', op: 'under', value: 5000 }, { field: 'account', op: 'is', value: 'checking' }],
      actions: [{ type: 'rename', merchant: 'Target run' }, { type: 'tag', tag: 'Small' }, { type: 'exclude' }]
    })
    expect(await byId(core, 'a')).toMatchObject({ merchant: 'Target run', tags: ['Small'], excluded: true })
    expect(await byId(core, 'b')).toMatchObject({ merchant: 'Target', tags: [], excluded: false })
  })

  it('keeps edits and applies rules when the bank sends changes', async () => {
    await core.updateTransactions({ ids: ['a'], patch: { categoryId: 'gifts', merchant: 'Present', notes: 'for Ana', tags: ['Family'] } })
    await core.saveRule(categorize('walmart', 'groceries'))
    plaid.pages.set('c1', { next_cursor: 'c2', modified: [purchase('a', 45, 'Target Store')], added: [purchase('e', 30, 'Walmart')] })
    await core.sync()
    expect(await byId(core, 'a')).toMatchObject({ amount: -4500, merchant: 'Present', categoryId: 'gifts', notes: 'for Ana', tags: ['Family'] })
    expect(await byId(core, 'e')).toMatchObject({ categoryId: 'groceries', categorySource: 'rule' })
  })

  it('moves everything out of a deleted category', async () => {
    const hobby = await core.saveCategory({ name: 'Hobby', group: 'Fun', kind: 'expense', emoji: '🎨' })
    await core.updateTransactions({ ids: ['a'], patch: { categoryId: hobby.id } })
    await core.saveRule(categorize('mystery', hobby.id))
    await core.deleteCategory({ id: hobby.id, moveTo: 'entertainment' })
    expect((await rows(core)).filter((t) => t.categoryId === 'entertainment').map((t) => t.id).sort()).toEqual(['a', 'd'])
    expect(() => core.deleteCategory({ id: 'groceries', moveTo: 'shopping' })).toThrow('Built-in')
  })
})

describe('transfers and card payments', () => {
  it('never count as income or spending', async () => {
    const plaid = new FakePlaid()
    const category = (primary: string, detailed: string) => ({ personal_finance_category: { primary, detailed } })
    plaid.pages.set('', { next_cursor: 'c1', added: [
      purchase('pay', -2000, 'Employer', category('INCOME', 'INCOME_SALARY')),
      purchase('shop', 100, 'Target', { account_id: 'card' }),
      purchase('out', 100, 'Card', category('LOAN_PAYMENTS', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT')),
      purchase('in', -100, 'Card', { account_id: 'card', ...category('LOAN_PAYMENTS', 'LOAN_PAYMENTS_OTHER_PAYMENT') }),
      purchase('save', 300, 'Savings', category('TRANSFER_OUT', 'TRANSFER_OUT_SAVINGS')),
      purchase('refund', -30, 'Target', { account_id: 'card' })
    ] })
    const { core } = start({ fetch: plaid.fetch })
    await core.connectSandboxBank()
    const flow = await core.getCashFlow({ from: '2026-06-01', to: '2026-06-30' })
    expect(flow.months).toMatchObject([{ month: '2026-06', income: 200_000, expenses: 7000 }])
    expect(flow.byCategory.map((c) => [c.category.id, c.total])).toEqual([['paychecks', 200_000], ['shopping', 7000]])
    expect(await core.listTransactions({})).toMatchObject({ total: 6, sumIn: 203_000, sumOut: -10_000 })
  })
})

describe('budgets', () => {
  it('carries what is left, or overspent, from each period since the budget was set', async () => {
    const { core, checking, setToday } = await withChecking('2026-03-10')
    await core.setBudget({ categoryId: 'paychecks', period: 'month', amount: 500_000, rollsOver: false })
    await core.setBudget({ categoryId: 'groceries', period: 'month', amount: 50_000, rollsOver: true })
    await core.setBudget({ categoryId: 'restaurants', period: 'month', amount: 20_000, rollsOver: false })
    setToday('2026-05-20')
    const spend = (date: string, amount: number, categoryId = 'groceries') => core.addTransaction({ accountId: checking, date, merchant: 'Shop', amount: -amount, categoryId })
    await spend('2026-02-10', 99_000)
    await spend('2026-03-12', 40_000)
    await spend('2026-04-12', 75_000)
    await spend('2026-04-13', 5000, 'restaurants')
    await spend('2026-05-02', 10_000)
    const line = async (start: string, id: string) => (await core.getBudget({ period: 'month', start })).expenses.find((l) => l.category.id === id)
    expect(await line('2026-04-01', 'groceries')).toMatchObject({ budget: 50_000, actual: 75_000, rollover: 10_000 })
    expect(await line('2026-05-01', 'groceries')).toMatchObject({ budget: 50_000, actual: 10_000, rollover: -15_000 })
    expect(await line('2026-05-01', 'restaurants')).toMatchObject({ budget: 20_000, actual: 0, rollover: 0 })
    await core.setBudget({ categoryId: 'groceries', period: 'month', amount: 60_000, rollsOver: true })
    expect(await line('2026-05-01', 'groceries')).toMatchObject({ budget: 60_000, rollover: -15_000 })
    expect(await line('2026-04-01', 'groceries')).toMatchObject({ budget: 50_000 })
  })

  it('keeps weekly budgets apart, with weeks from Sunday to Saturday', async () => {
    const { core, checking } = await withChecking('2026-06-17')
    await core.setBudget({ categoryId: 'paychecks', period: 'week', amount: 100_000, rollsOver: false })
    await core.setBudget({ categoryId: 'coffee', period: 'week', amount: 1500, rollsOver: false })
    for (const [date, amount] of [['2026-06-13', -100], ['2026-06-14', -200], ['2026-06-17', -400]] as const) await core.addTransaction({ accountId: checking, date, merchant: 'Cafe', amount, categoryId: 'coffee' })
    const week = await core.getBudget({ period: 'week', start: '2026-06-17' })
    expect(week).toMatchObject({ start: '2026-06-14', end: '2026-06-20', daysLeft: 4 })
    expect(week.expenses).toMatchObject([{ budget: 1500, actual: 600 }])
    expect((await core.getBudget({ period: 'month', start: '2026-06-01' })).expenses).toMatchObject([{ budget: 0, actual: 700 }])
  })

  it('leaves a first month with only some of its days out of the average', async () => {
    const { core, checking } = await withChecking('2026-06-17')
    for (const [date, amount] of [['2026-03-20', 10_000], ['2026-04-05', 20_000], ['2026-05-05', 20_000]] as const) await core.addTransaction({ accountId: checking, date, merchant: 'Market', amount: -amount, categoryId: 'groceries' })
    expect((await core.getBudget({ period: 'month', start: '2026-06-01' })).expenses).toMatchObject([{ average: 20_000 }])
  })

  it('averages the last six full periods, and keeps a line for a bill that has not come yet', async () => {
    const { core, checking } = await withChecking('2026-06-17')
    for (const [month, amount] of [['2025-11', 6000], ['2025-12', 6000], ['2026-02', 3000], ['2026-05', 9000]] as const) {
      await core.addTransaction({ accountId: checking, date: `${month}-01`, merchant: 'Vet', amount: -amount, categoryId: 'pets' })
    }
    const pets = async () => (await core.getBudget({ period: 'month', start: '2026-06-01' })).expenses
    expect(await pets()).toMatchObject([{ category: { id: 'pets' }, budget: 0, actual: 0, average: 3000 }])
    await core.addTransaction({ accountId: checking, date: '2026-06-02', merchant: 'Vet', amount: -50_000, categoryId: 'pets' })
    expect(await pets()).toMatchObject([{ actual: 50_000, average: 3000 }])
  })

  const set = (core: Core, categoryId: string, amount: number) => core.setBudget({ categoryId, period: 'month', amount, rollsOver: false })
  const june = (core: Core) => core.getBudget({ period: 'month', start: '2026-06-01' })

  it('cannot hand out more than the income, but can always be lowered', async () => {
    const { core } = await withChecking('2026-06-17')
    expect(() => set(core, 'rent', 1)).toThrow('Set your income first')
    await set(core, 'paychecks', 500_000)
    await set(core, 'rent', 300_000)
    expect(() => set(core, 'groceries', 200_001)).toThrow('$2,000 here')
    await set(core, 'groceries', 200_000)
    expect(allocation(await june(core))).toEqual({ income: 500_000, budgeted: 500_000, left: 0 })
    expect(() => set(core, 'coffee', 100)).toThrow('All of your income is budgeted')
    await set(core, 'paychecks', 400_000)
    expect(allocation(await june(core)).left).toBe(-100_000)
    await set(core, 'rent', 250_000)
    expect(() => set(core, 'rent', 260_000)).toThrow()
    expect(allocation(await june(core)).left).toBe(-50_000)
  })

  it('counts on the usual income until an amount is typed, even when that amount is zero', async () => {
    const { core, checking } = await withChecking('2026-06-17')
    for (const month of ['04', '05']) await core.addTransaction({ accountId: checking, date: `2026-${month}-01`, merchant: 'Work', amount: 400_000, categoryId: 'paychecks' })
    await core.addTransaction({ accountId: checking, date: '2026-06-03', merchant: 'Refund', amount: 9_000, categoryId: 'other-income' })
    // April is the first month and starts on its first day, so both months count.
    expect(allocation(await june(core)).income).toBe(409_000)
    await set(core, 'paychecks', 0)
    expect(allocation(await june(core)).income).toBe(9_000)
  })

  it('lets extra income be budgeted once it arrives', async () => {
    const { core, checking } = await withChecking('2026-06-17')
    await set(core, 'paychecks', 400_000)
    await core.addTransaction({ accountId: checking, date: '2026-06-02', merchant: 'Work', amount: 550_000, categoryId: 'paychecks' })
    await set(core, 'rent', 500_000)
    expect(allocation(await june(core)).left).toBe(50_000)
    expect(allocation(await core.getBudget({ period: 'month', start: '2026-07-01' })).left).toBe(-100_000)
  })

  it('fills only the usual amounts that fit', async () => {
    const { core, checking } = await withChecking('2026-06-17')
    for (const [categoryId, amount] of [['rent', 200_000], ['groceries', 90_000], ['coffee', 5_000]] as const) await core.addTransaction({ accountId: checking, date: '2026-05-01', merchant: 'Shop', amount: -amount, categoryId })
    const { expenses } = await june(core)
    const ids = (left: number) => fitting(expenses, left).map((l) => l.category.id).sort()
    expect(ids(295_000)).toEqual(['coffee', 'groceries', 'rent'])
    expect(ids(206_000)).toEqual(['coffee', 'rent'])
    expect(ids(0)).toEqual([])
  })
})

describe('transactions added by hand', () => {
  it('move the balance of an account kept by hand, and give it back when deleted', async () => {
    const { core, checking } = await withChecking()
    await core.addTransaction({ accountId: checking, date: '2026-06-10', merchant: 'Market', amount: -10_000, categoryId: 'groceries' })
    const [added] = await rows(core)
    expect(added).toMatchObject({ manual: true, reviewed: true, categorySource: 'user' })
    const balance = async () => (await core.listAccounts())[0]!.balance
    expect(await balance()).toBe(490_000)
    await core.deleteTransaction(added!.id)
    expect(await rows(core)).toEqual([])
    expect(await balance()).toBe(500_000)
    expect((await core.getNetWorth({ from: '2026-06-01' })).at(-1)?.net).toBe(500_000)
  })

  it('are the only ones that can be deleted', async () => {
    const plaid = new FakePlaid()
    plaid.pages.set('', { next_cursor: 'c1', added: [purchase('a', 1, 'A')] })
    const { core } = start({ fetch: plaid.fetch })
    await core.connectSandboxBank()
    expect(await byId(core, 'a')).toMatchObject({ manual: false })
    expect(() => core.deleteTransaction('a')).toThrow('added yourself')
    await core.addTransaction({ accountId: 'checking', date: '2026-06-01', merchant: 'Cash tip', amount: -500, categoryId: 'personal' })
    expect((await core.listAccounts()).find((a) => a.id === 'checking')?.balance).toBe(100_000)
  })
})

describe('splitting a transaction', () => {
  it('counts the parts instead of the original, and can be undone', async () => {
    const { core, checking } = await withChecking()
    await core.addTransaction({ accountId: checking, date: '2026-06-10', merchant: 'Costco', amount: -10_000, categoryId: 'groceries' })
    const { id } = (await rows(core))[0]!
    expect(() => core.splitTransaction({ id, parts: [{ amount: -6000, categoryId: 'groceries' }, { amount: -3000, categoryId: 'shopping' }] })).toThrow('add up')
    await core.splitTransaction({ id, parts: [{ amount: -6000, categoryId: 'groceries' }, { amount: -4000, categoryId: 'shopping' }] })
    const page = await core.listTransactions({})
    expect(page).toMatchObject({ total: 2, sumOut: -10_000 })
    expect(page.rows.every((t) => t.splitParentId === id && !t.manual)).toBe(true)
    const totals = async () => (await core.getCashFlow({ from: '2026-06-01', to: '2026-06-30' })).byCategory.map((c) => [c.category.id, c.total])
    expect(await totals()).toEqual([['groceries', 6000], ['shopping', 4000]])
    expect((await core.listAccounts())[0]!.balance).toBe(490_000)
    await core.splitTransaction({ id, parts: [] })
    expect(await totals()).toEqual([['groceries', 10_000]])
  })
})

describe('splits and exclusions', () => {
  it('keep what the owner set on a part when the amounts change', async () => {
    const { core, checking } = await withChecking()
    await core.addTransaction({ accountId: checking, date: '2026-06-10', merchant: 'Costco', amount: -10_000, categoryId: 'groceries' })
    const { id } = (await rows(core))[0]!
    await core.splitTransaction({ id, parts: [{ amount: -6000, categoryId: 'groceries' }, { amount: -4000, categoryId: 'shopping' }] })
    await core.updateTransactions({ ids: [(await rows(core)).find((t) => t.categoryId === 'shopping')!.id], patch: { excluded: true, notes: 'for work', tags: ['Claim'] } })
    await core.splitTransaction({ id, parts: [{ amount: -4500, categoryId: 'shopping' }, { amount: -5500, categoryId: 'groceries' }] })
    const parts = await rows(core)
    expect(parts.find((t) => t.categoryId === 'shopping')).toMatchObject({ amount: -4500, excluded: true, notes: 'for work', tags: ['Claim'] })
    expect(parts.find((t) => t.categoryId === 'groceries')).toMatchObject({ amount: -5500, excluded: false, notes: '', tags: [] })
  })

  it('leave excluded transactions out of the totals of a category too', async () => {
    const { core, checking } = await withChecking()
    for (const amount of [-1000, -2000]) await core.addTransaction({ accountId: checking, date: '2026-06-10', merchant: 'Market', amount, categoryId: 'groceries' })
    await core.addTransaction({ accountId: checking, date: '2026-06-10', merchant: 'Savings', amount: -7000, categoryId: 'transfer' })
    await core.updateTransactions({ ids: [(await rows(core)).find((t) => t.amount === -2000)!.id], patch: { excluded: true } })
    expect(await core.listTransactions({ categoryIds: ['groceries'] })).toMatchObject({ total: 2, sumOut: -1000 })
    expect(await core.listTransactions({ categoryIds: ['transfer'] })).toMatchObject({ sumOut: -7000 })
  })

  it('count a split card payment once in the plan', async () => {
    const { core } = await withChecking('2026-06-15')
    await core.addManualAccount({ name: 'Card', kind: 'credit', subtype: 'credit card', balance: 900_000 })
    const card = (await core.listAccounts()).find((a) => a.name === 'Card')!.id
    await core.addTransaction({ accountId: card, date: '2026-05-01', merchant: 'Payment', amount: 60_000, categoryId: 'transfer' })
    const payment = async () => (await core.getPlanSeed()).start.debts[0]!.monthlyPayment
    const before = await payment()
    await core.splitTransaction({ id: (await rows(core))[0]!.id, parts: [{ amount: 40_000, categoryId: 'transfer' }, { amount: 20_000, categoryId: 'credit-card-payment' }] })
    expect([before, await payment()]).toEqual([600, 600])
  })
})

describe('recurring choices', () => {
  it('follow the merchant when the owner renames it', async () => {
    const { core, checking } = await withChecking('2026-04-20')
    const pay = (date: string, merchant: string, amount: number) => core.addTransaction({ accountId: checking, date, merchant, amount, categoryId: 'personal' })
    await pay('2026-04-02', 'SQ PNO 42', -8000)
    for (const month of ['01', '02', '03', '04']) await pay(`2026-${month}-05`, 'Gym', -4000)
    const ids = async (merchant: string) => (await rows(core)).filter((t) => t.merchant === merchant).map((t) => t.id)
    await core.addRecurring({ transactionId: (await ids('SQ PNO 42'))[0]!, cadence: 'monthly' })
    await core.updateRecurring({ id: (await core.listRecurring()).find((r) => r.merchant === 'Gym')!.id, status: 'dismissed' })
    await core.updateTransactions({ ids: await ids('SQ PNO 42'), patch: { merchant: 'Piano lessons' } })
    await core.saveRule({ conditions: [{ field: 'merchant', op: 'equals', value: 'Gym' }], actions: [{ type: 'rename', merchant: 'Climbing' }] })
    expect((await core.listRecurring()).map((r) => [r.merchant, r.status])).toEqual([['Piano lessons', 'confirmed'], ['Climbing', 'dismissed']])
  })

  it('keep what the owner marked by hand, confirmed or dismissed through later changes', async () => {
    const { core, checking, setToday, ...harness } = await withChecking('2026-04-20')
    const pay = (date: string, merchant: string, amount: number) => core.addTransaction({ accountId: checking, date, merchant, amount, categoryId: 'personal' })
    await pay('2026-04-02', 'Piano lessons', -8000)
    for (const month of ['01', '02', '03', '04']) await pay(`2026-${month}-05`, 'Gym', -4000)
    expect((await core.listRecurring()).map((r) => [r.merchant, r.status])).toEqual([['Gym', 'detected']])
    await core.addRecurring({ transactionId: (await rows(core)).find((t) => t.merchant === 'Piano lessons')!.id, cadence: 'monthly' })
    await core.updateRecurring({ id: (await core.listRecurring()).find((r) => r.merchant === 'Gym')!.id, status: 'dismissed' })
    await pay('2026-04-19', 'Something else', -100)
    const now = async (from: Core) => Object.fromEntries((await from.listRecurring()).map((r) => [r.merchant, [r.status, r.cadence, r.nextDate]]))
    expect(await now(core)).toEqual({ 'Piano lessons': ['confirmed', 'monthly', '2026-05-02'], Gym: ['dismissed', 'monthly', '2026-05-05'] })
    setToday('2026-07-20')
    // The gym stopped, so it goes. The lessons stay, because the owner said so.
    expect(await now(harness.restart())).toEqual({ 'Piano lessons': ['confirmed', 'monthly', '2026-08-02'] })
  })
})

describe('export', () => {
  it('writes what the filter shows and defuses formulas', async () => {
    const { core, checking, saved } = await withChecking()
    await core.addTransaction({ accountId: checking, date: '2026-06-10', merchant: '=HYPERLINK("http://x","y")', amount: -1234, categoryId: 'shopping' })
    await core.addTransaction({ accountId: checking, date: '2026-06-11', merchant: 'Left out', amount: -999, categoryId: 'gifts' })
    await core.exportTransactions({ categoryIds: ['shopping'] })
    const lines = saved[0]!.contents.trim().split('\r\n')
    expect(lines).toHaveLength(2)
    expect(lines[1]).toContain(`2026-06-10,"'=HYPERLINK(""http://x"",""y"")",Shopping,Checking,-12.34`)
  })
})

describe('accounts and net worth', () => {
  it('works balances back through transactions before the first snapshot and forward after it', async () => {
    const plaid = new FakePlaid()
    plaid.accounts = [account('checking', 'depository', 'checking', 1000), account('card', 'credit', 'credit card', 250), account('car', 'loan', 'auto', 9000)]
    plaid.pages.set('', { next_cursor: 'c1', added: [
      purchase('a', 100, 'Target', { date: '2026-06-09' }), purchase('b', 50, 'Target', { date: '2026-06-12', account_id: 'card' }),
      purchase('a2', 100, 'Target', { date: '2026-06-10' }), purchase('p', 70, 'Target', { date: '2026-06-14', pending: true })
    ] })
    const { core, setToday } = start({ fetch: plaid.fetch, today: '2026-06-15' })
    await core.connectSandboxBank()
    const on = async (date: string) => (await core.getNetWorth({ from: '2026-06-01' })).find((p) => p.date === date)
    expect(await on('2026-06-15')).toEqual({ date: '2026-06-15', assets: 100_000, debts: -925_000, net: -825_000 })
    expect(await on('2026-06-11')).toEqual({ date: '2026-06-11', assets: 100_000, debts: -920_000, net: -820_000 })
    expect(await on('2026-06-09')).toMatchObject({ assets: 110_000 })
    plaid.accounts[0] = account('checking', 'depository', 'checking', 800)
    plaid.pages.set('c1', { next_cursor: 'c2', added: [purchase('c', 200, 'Target', { date: '2026-06-18' })] })
    setToday('2026-06-20')
    await core.sync()
    expect(await on('2026-06-17')).toMatchObject({ assets: 100_000 })
    expect(await on('2026-06-18')).toMatchObject({ assets: 80_000 })
  })

  it('gives a day the same worth however far back the chart starts', async () => {
    const plaid = new FakePlaid()
    plaid.accounts = [account('checking', 'depository', 'checking', 1000)]
    plaid.pages.set('', { next_cursor: 'c1', added: [purchase('a', 1, 'A', { date: '2026-05-01' })] })
    const { core, setToday } = start({ fetch: plaid.fetch, today: '2026-06-01' })
    await core.connectSandboxBank()
    plaid.accounts[0] = account('checking', 'depository', 'checking', 700)
    plaid.pages.set('c1', { next_cursor: 'c2', added: [purchase('b', 100, 'B', { date: '2026-06-05' }), purchase('c', 200, 'C', { date: '2026-06-18' })] })
    setToday('2026-06-20')
    await core.sync()
    const on = async (from: string, date: string) => (await core.getNetWorth({ from })).find((p) => p.date === date)?.net
    expect(await on('2026-05-20', '2026-06-12')).toBe(90_000)
    expect(await on('2026-06-10', '2026-06-12')).toBe(90_000)
  })

  it('stores typed-in debts as negative and leaves hidden accounts out', async () => {
    const { core } = await withChecking()
    await core.addManualAccount({ name: 'Family loan', kind: 'loan', subtype: 'other', balance: 100_000 })
    const latest = async () => (await core.getNetWorth({ from: '2026-06-01' })).at(-1)
    expect(await latest()).toMatchObject({ assets: 500_000, debts: -100_000, net: 400_000 })
    expect(await core.listDebts()).toMatchObject([{ owed: 100_000 }])
    await core.updateAccount({ id: (await core.listAccounts()).find((a) => a.name === 'Family loan')!.id, hidden: true })
    expect(await latest()).toMatchObject({ debts: 0, net: 500_000 })
  })
})

describe('settings', () => {
  it('survive a restart, and personal ones stay with their profile', async () => {
    const harness = start()
    await harness.core.saveSettings({ theme: 'dark', birthYear: 1990, grossSalary: 9_000_000 })
    const core = harness.restart()
    expect(core.getStatus()).toMatchObject({ profile: 'live' })
    expect(core.getSettings()).toMatchObject({ theme: 'dark', birthYear: 1990, grossSalary: 9_000_000 })
    await core.setProfile('demo')
    expect(core.getSettings()).toMatchObject({ theme: 'dark' })
    expect((await core.getSettings()).birthYear).not.toBe(1990)
    expect(() => core.saveSettings({ stateTaxRate: 9 })).toThrow('out of range')
    expect(harness.restart().getStatus()).toMatchObject({ profile: 'demo' })
  })
})

describe('where the life plan starts', () => {
  it('is the net worth shown on the accounts page, whatever the accounts are', async () => {
    const { core } = start()
    const startsAt = async () => project(newPlan(await core.getPlanSeed(), { id: 'p', name: 'Plan', startYear: 2027 }), null).startNetWorth
    const worth = async () => (await core.listAccounts()).filter((a) => !a.hidden).reduce((sum, a) => sum + a.balance, 0) / 100
    const add = (name: string, kind: 'cash' | 'investment' | 'credit' | 'loan' | 'other', subtype: string, balance: number) => core.addManualAccount({ name, kind, subtype, balance })
    await add('Checking', 'cash', 'checking', 123_456)
    await add('401(k)', 'investment', '401k', 5_000_001)
    await add('Roth', 'investment', 'roth', 700_050)
    await add('Brokerage', 'investment', 'brokerage', 900_099)
    await add('Card', 'credit', 'credit card', 45_067)
    await add('House', 'other', 'home', 30_000_000)
    expect(await startsAt()).toBeCloseTo(await worth(), 2)
    await add('Margin', 'investment', 'brokerage', -200_000)
    expect(await startsAt()).toBeCloseTo(await worth(), 2)
    await add('Overdrawn', 'cash', 'checking', -300_000)
    expect(await startsAt()).toBeCloseTo(await worth(), 2)
  })
})

it('points out a loan that is paid from here but not connected, until it is added or ignored', async () => {
  const { core } = start()
  await core.addManualAccount({ name: 'Checking', kind: 'cash', subtype: 'checking', balance: 100_000 })
  const [checking] = await core.listAccounts()
  for (const date of ['2026-04-08', '2026-06-08']) await core.addTransaction({ accountId: checking!.id, date, merchant: 'Dept Education', amount: -12_000, categoryId: 'student-loans' })
  await core.addTransaction({ accountId: checking!.id, date: '2025-06-08', merchant: 'Old Lender', amount: -5_000, categoryId: 'mortgage' })
  expect(await core.listUnseenLoans()).toEqual([{ type: 'student loan', merchant: 'Dept Education', date: '2026-06-08', paid: 12_000 }])
  await core.ignoreUnseenLoan('student loan')
  expect(await core.listUnseenLoans()).toEqual([])
  await core.addTransaction({ accountId: checking!.id, date: '2026-06-09', merchant: 'Motor Credit', amount: -30_000, categoryId: 'auto-payment' })
  expect(await core.listUnseenLoans()).toHaveLength(1)
  await core.addManualAccount({ name: 'Car loan', kind: 'loan', subtype: 'auto', balance: -900_000 })
  expect(await core.listUnseenLoans()).toEqual([])
})
