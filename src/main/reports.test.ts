import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Report, ReportFilter, ReportInput, TransactionFilter } from '@shared/types'
import type { Core } from './core'
import { account, FakePlaid, purchase, start } from './testing/harness'

const TODAY = '2026-12-21'
const months = (from: string, to: string) => {
  const list: ReportInput['buckets'] = []
  for (let at = new Date(`${from}T00:00:00Z`); at.toISOString().slice(0, 10) <= to; at = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1))) {
    const end = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).toISOString().slice(0, 10)
    list.push({ from: at.toISOString().slice(0, 10), to: end < to ? end : to, name: at.toISOString().slice(0, 7) })
  }
  return list
}
const ask = (from: string, to: string, by: ReportInput['by'] = 'category', filter: ReportFilter = {}): ReportInput =>
  ({ by, span: { from, to, name: 'Now' }, before: { from: '2025-01-01', to: '2025-06-30', name: 'Before' }, buckets: months(from, to), filter })
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

/** Every total on the page, checked against the transactions it opens. */
async function agrees(core: Core, input: ReportInput): Promise<Report> {
  const report = await core.getReport(input)
  for (const kind of ['income', 'expense'] as const) {
    const side = report[kind], sign = kind === 'income' ? 1 : -1
    const opened = async (more: TransactionFilter): Promise<{ net: number; total: number }> => {
      const page = await core.listTransactions({ ...input.filter, from: input.span.from, to: input.span.to, counted: kind, ...more })
      expect(page.sumIn + page.sumOut).toBe(sum(page.rows.map((t) => t.amount)))
      return { net: sign * (page.sumIn + page.sumOut) || 0, total: page.total }
    }
    expect(sum(side.rows.map((r) => r.total))).toBe(side.total)
    expect((await opened({})).net).toBe(side.total)
    for (const [i, bucket] of input.buckets.entries()) expect((await opened({ from: bucket.from, to: bucket.to })).net).toBe(sum(side.rows.map((r) => r.parts[i]!)))
    for (const row of side.rows) {
      expect(sum(row.parts)).toBe(row.total)
      expect(await opened(input.by === 'merchant' ? { merchants: [row.id] } : { categoryIds: row.categoryIds })).toEqual({ net: row.total, total: row.count })
    }
  }
  return report
}

/** One bank with a refund, a look-alike merchant, a split, a transfer and a row left out. */
async function small(): Promise<{ core: Core; plaid: FakePlaid }> {
  const plaid = new FakePlaid()
  plaid.accounts = [account('checking', 'depository', 'checking', 1000), account('savings', 'depository', 'savings', 1000), account('card', 'credit', 'credit card', 250)]
  const deposit = (id: string, amount: number, name: string, detailed: string, more = {}) => purchase(id, amount, name, { personal_finance_category: { primary: 'TRANSFER_IN', detailed }, ...more })
  plaid.pages.set('', { next_cursor: 'c1', added: [
    purchase('buy', 100, 'Target'), purchase('refund', -36, 'Target'), purchase('like', 20, 'Target Optical'), purchase('split', 90, 'Costco'), purchase('out', 70, 'Work trip'),
    purchase('hid', 55, 'Card shop', { account_id: 'card' }),
    purchase('pay', -900, 'Employer', { personal_finance_category: { primary: 'INCOME', detailed: 'INCOME_WAGES' } }),
    deposit('check', -250, 'Mobile deposit', 'TRANSFER_IN_DEPOSIT'),
    deposit('moved', -300, 'From savings', 'TRANSFER_IN_ACCOUNT_TRANSFER'),
    purchase('left', 300, 'To checking', { account_id: 'savings', date: '2026-06-08', personal_finance_category: { primary: 'TRANSFER_OUT', detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER' } }),
    purchase('sent', 40, 'Zelle', { personal_finance_category: { primary: 'TRANSFER_OUT', detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER' } }),
    deposit('got', -45, 'Zelle', 'TRANSFER_IN_ACCOUNT_TRANSFER')
  ] })
  const { core } = start({ fetch: plaid.fetch })
  await core.connectSandboxBank()
  await core.splitTransaction({ id: 'split', parts: [{ amount: -60_00, categoryId: 'groceries' }, { amount: -30_00, categoryId: 'gifts' }] })
  await core.updateTransactions({ ids: ['out'], patch: { excluded: true } })
  await core.updateTransactions({ ids: ['like'], patch: { notes: 'near Target' } })
  await core.updateAccount({ id: 'card', hidden: true })
  return { core, plaid }
}
const june = (by: ReportInput['by'] = 'category', filter: ReportFilter = {}) => ask('2026-06-01', '2026-06-30', by, filter)

describe('a report', () => {
  it('matches its transactions to the cent for any filter, over two years of the demo', async () => {
    const { core } = start({ profile: 'demo', today: TODAY })
    const [checking, card] = await core.listAccounts()
    const { rows } = await core.listTransactions({ counted: 'expense' })
    await core.updateTransactions({ ids: [rows[3]!.id, rows[8]!.id], patch: { excluded: true } })
    await core.updateTransactions({ ids: [rows[5]!.id, rows[9]!.id], patch: { tags: ['trip'] } })
    const filters: ReportFilter[] = [
      {}, { accountIds: [card!.id] }, { accountIds: [checking!.id, card!.id], minAbs: 20_00 }, { categoryIds: ['groceries', 'restaurants'], maxAbs: 80_00 },
      { merchants: [rows[0]!.merchant, rows[1]!.merchant] }, { tags: ['trip'] }
    ]
    for (const by of ['category', 'group', 'merchant'] as const) for (const filter of filters) await agrees(core, ask('2026-07-01', TODAY, by, filter))
    await core.updateAccount({ id: card!.id, hidden: true })
    await agrees(core, ask('2026-07-01', TODAY))
    await agrees(core, ask('2026-07-01', TODAY, 'group', { accountIds: [card!.id] }))
  }, 30_000)

  it('counts refunds against spending and leaves out transfers, excluded rows and hidden accounts', async () => {
    const { core } = await small()
    const report = await agrees(core, june())
    expect(report.expense.total).toBe(174_00)
    expect(report.income.total).toBe(900_00)
    expect(report.leftOut).toEqual({ transfers: 5, excluded: 1, hiddenAccounts: 1 })
    expect((await core.listTransactions({ counted: 'transfer' })).total).toBe(5)
    expect((await core.listTransactions({ counted: 'excluded' })).rows.map((t) => t.id)).toEqual(['out'])
    expect(await core.listTransactions({ counted: 'expense' })).toMatchObject({ sumOut: -210_00, sumIn: 36_00 })
  })

  it('opens exactly one merchant', async () => {
    const { core } = await small()
    const report = await agrees(core, june('merchant'))
    expect(report.expense.rows.find((r) => r.id === 'Target')).toMatchObject({ total: 64_00, count: 2 })
    expect((await core.listTransactions({ merchants: ['Target'] })).rows.map((t) => t.id).sort()).toEqual(['buy', 'refund'])
  })

  it('answers for two years of the demo well within 200 ms', async () => {
    const { core } = start({ profile: 'demo', today: TODAY })
    const input = ask('2024-12-01', TODAY, 'merchant')
    await core.getReport(input)
    const began = performance.now()
    await core.getReport(input)
    expect(performance.now() - began).toBeLessThan(200)
  })

  it('saves its table with a column for each bar, and the chart as a picture', async () => {
    const plaid = await small()
    const harness = start({ profile: 'demo', today: TODAY })
    expect(await plaid.core.exportReport({ ...june(), side: 'expense' })).toMatchObject({ type: 'saved' })
    await harness.core.exportReport({ ...ask('2026-10-01', '2026-11-30', 'group'), side: 'expense' })
    const { name, contents } = harness.saved[0]!
    expect(name).toBe('Plotline spending 2026-10-01 to 2026-11-30.csv')
    const [head, ...lines] = contents.replace('\uFEFF', '').trim().split('\r\n')
    expect(head).toBe('Group,Transactions,Share,Now,Before,2026-10,2026-11')
    const totals = lines.at(-1)!.split(',')
    expect(totals[0]).toBe('Total')
    expect(Number(totals[3])).toBeCloseTo(Number(totals[5]) + Number(totals[6]), 2)
    await expect(async () => harness.core.saveChart({ png: new Uint8Array([1, 2, 3]) })).rejects.toThrow('could not be made')
    expect(await harness.core.saveChart({ png: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]) })).toMatchObject({ type: 'saved' })
  })
})

describe('deposits filed as transfers', () => {
  const dates = { from: '2026-06-01', to: '2026-06-30' }

  it('lists the ones with no other half, with what Plaid called them', async () => {
    const { core } = await small()
    const found = await core.listDeposits(dates)
    expect(found.map((t) => [t.id, t.bank?.label])).toEqual([['check', 'Transfer in, deposit'], ['got', 'Transfer in, account transfer']])
    expect(await core.listDeposits({ from: '2026-05-01', to: '2026-05-31' })).toEqual([])
  })

  it('changes nothing until one is decided, and forgets one that is', async () => {
    const { core } = await small()
    await core.updateTransactions({ ids: ['check'], patch: { categoryId: 'other-income' } })
    expect((await core.getReport(june())).income.total).toBe(1150_00)
    await core.updateTransactions({ ids: ['got'], patch: { categoryId: 'transfer' } })
    expect(await core.listDeposits(dates)).toEqual([])
    expect((await core.getReport(june())).income.total).toBe(1150_00)
  })

  it('can always count money in from someone, without touching money sent to them', async () => {
    const { core } = await small()
    await core.saveRule({ conditions: [{ field: 'merchant', op: 'equals', value: 'Zelle' }, { field: 'direction', op: 'is', value: 'in' }], actions: [{ type: 'category', categoryId: 'other-income' }] })
    const { rows } = await core.listTransactions({ merchants: ['Zelle'] })
    expect(Object.fromEntries(rows.map((t) => [t.id, t.categoryId]))).toEqual({ got: 'other-income', sent: 'transfer' })
  })
})

it('says whether Plaid or the name settled a category', async () => {
  const plaid = new FakePlaid()
  const other = { primary: 'TRANSFER_OUT', detailed: 'TRANSFER_OUT_OTHER_TRANSFER_OUT' }
  plaid.pages.set('', { next_cursor: 'c1', added: [
    purchase('plaid', 40, 'Target'), purchase('name', 12, 'Verizon', { personal_finance_category: other }), purchase('none', 60, 'Mystery', { personal_finance_category: null })
  ] })
  const { core } = start({ fetch: plaid.fetch })
  await core.connectSandboxBank()
  const { rows } = await core.listTransactions({})
  expect(Object.fromEntries(rows.map((t) => [t.id, t.bank]))).toEqual({
    plaid: { label: 'General merchandise, superstores', clue: 'plaid' }, name: { label: 'Transfer out, other transfer out', clue: 'name' }, none: { label: null, clue: 'none' }
  })
})

describe('chart colors', () => {
  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
    return .2126 * r! + .7152 * g! + .0722 * b!
  }
  const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x! + .05) / (y! + .05) }
  const css = readFileSync(new URL('../renderer/src/theme.css', import.meta.url), 'utf8')
  const themes = { light: css.slice(css.indexOf(':root {'), css.indexOf('}')), dark: css.slice(css.indexOf(":root[data-theme='dark']"), css.indexOf('* {')) }
  it.each(Object.entries(themes))('stand out from the page in the %s theme', (_, theme) => {
    const color = (name: string) => theme.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))![1]!
    for (const text of ['ink', 'ink-2', 'ink-3']) expect(contrast(color(text), color('surface')), text).toBeGreaterThanOrEqual(4.5)
    for (const mark of ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c-other']) expect(contrast(color(mark), color('surface')), mark).toBeGreaterThanOrEqual(3)
  })
})
