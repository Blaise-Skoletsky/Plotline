import { describe, expect, it } from 'vitest'
import { start } from './testing/harness'

const TODAY = '2026-12-21'

describe('the demo', () => {
  it('has about two years of data that agrees with itself', async () => {
    const { core } = start({ profile: 'demo', today: TODAY })
    const accounts = await core.listAccounts()
    const worth = await core.getNetWorth({ from: '2000-01-01' })
    expect(accounts.map((a) => a.subtype).sort()).toEqual(['401k', 'auto', 'brokerage', 'checking', 'credit card', 'credit card', 'roth', 'savings', 'student', 'vehicle'])
    expect(worth.at(-1)?.net).toBe(accounts.reduce((sum, a) => sum + a.balance, 0))
    expect(worth[0]!.date).toBe('2024-12-01')
    expect(worth.at(-1)!.net).toBeGreaterThan(worth[0]!.net * 1.5)
    // The biggest honest day is a paycheck and a bonus together.
    expect(Math.max(...worth.slice(1).map((p, i) => Math.abs(p.net - worth[i]!.net)))).toBeLessThan(700_000)
    const { rows, total } = await core.listTransactions({})
    expect(total).toBeGreaterThan(1400)
    expect(rows.some((t) => t.pending)).toBe(true)
    expect(rows.some((t) => !t.reviewed)).toBe(true)
    const checking = accounts.find((a) => a.subtype === 'checking')!
    let balance = checking.balance
    for (const t of rows.filter((r) => r.accountId === checking.id)) expect(balance -= t.amount).toBeGreaterThan(0)
  })

  it('shows the price rise, leaves out the subscription that stopped, and leaves a few to confirm', async () => {
    const { core } = start({ profile: 'demo', today: TODAY })
    const recurring = await core.listRecurring()
    expect(recurring.find((r) => r.merchant === 'Netflix')).toMatchObject({ cadence: 'monthly', priceChange: { from: -1549, to: -1799 } })
    expect(recurring.find((r) => r.merchant === 'Max')).toBeUndefined()
    expect(recurring.filter((r) => ['groceries', 'restaurants', 'coffee'].includes(r.categoryId)).map((r) => r.merchant)).toEqual(['Full Circle Farm Box'])
    expect(recurring.filter((r) => r.status === 'detected')).toHaveLength(3)
  })

  it('adds the days since it was last opened and keeps the changes made to it', async () => {
    const harness = start({ profile: 'demo', today: TODAY })
    const before = await harness.core.listTransactions({ to: '2026-12-18' })
    const edited = (await harness.core.listTransactions({})).rows.find((t) => t.pending)!
    await harness.core.updateTransactions({ ids: [edited.id], patch: { notes: 'mine' } })
    const rent = (await harness.core.listRecurring()).find((r) => r.categoryId === 'rent')!
    await harness.core.updateRecurring({ id: rent.id, status: 'dismissed' })
    harness.setToday('2027-01-10')
    const core = harness.restart()
    const after = await core.listTransactions({})
    expect(after.rows.filter((t) => t.date > TODAY).length).toBeGreaterThan(20)
    expect(after.rows.find((t) => t.id === edited.id)).toMatchObject({ pending: false, notes: 'mine' })
    expect((await core.listRecurring()).find((r) => r.categoryId === 'rent')).toMatchObject({ status: 'dismissed', lastDate: '2027-01-01' })
    const facts = (rows: typeof after.rows) => rows.map((t) => [t.id, t.amount, t.categoryId])
    expect(facts((await core.listTransactions({ to: '2026-12-18' })).rows)).toEqual(facts(before.rows))
    expect((await core.getNetWorth({ from: '2026-12-01' })).at(-1)!.net).toBe((await core.listAccounts()).reduce((sum, a) => sum + a.balance, 0))
  })

  it('gives the plan rent and spending apart, without debts or transfers', async () => {
    const { core } = start({ profile: 'demo', today: TODAY })
    const seed = await core.getPlanSeed()
    const flow = await core.getCashFlow({ from: '2026-06-01', to: '2026-11-30' })
    const monthly = (keep: (id: string) => boolean) => flow.byCategory.filter((c) => c.category.kind === 'expense' && keep(c.category.id)).reduce((sum, c) => sum + c.total, 0) / 600
    expect(seed.monthlyRent).toBeCloseTo(monthly((id) => id === 'rent'), 1)
    expect(seed.monthlySpending).toBeCloseTo(monthly((id) => !['rent', 'auto-payment', 'student-loans'].includes(id)), 1)
    expect(seed.start.debts).toHaveLength(4)
    expect(seed.salary).toBe(104_000)
    expect(Math.min(seed.start.pretax, seed.start.roth, seed.start.taxable, seed.start.taxableBasis)).toBeGreaterThan(0)
  })

  it('estimates the salary from pay when none is typed in, close to the real one', async () => {
    const { core } = start({ profile: 'demo', today: TODAY })
    await core.saveSettings({ grossSalary: null, retirementContributionRate: 0.1 })
    const { salary } = await core.getPlanSeed()
    expect(salary).toBeGreaterThan(90_000)
    expect(salary).toBeLessThan(125_000)
  })

  it('starts its plan next year from July on', async () => {
    expect(await start({ profile: 'demo', today: '2026-06-30' }).core.listPlans()).toMatchObject([{ startYear: 2026 }])
    expect(await start({ profile: 'demo', today: '2026-07-01' }).core.listPlans()).toMatchObject([{ startYear: 2027 }])
  })
})
