import type { CashFlow, Category, Debt, IsoDate, Settings, TaxFacts, UnseenLoan } from '@shared/types'
import type { PlanSeed } from '@shared/plan'
import { estimateTax } from '@shared/tax'
import { listCategories } from './budgets'
import { DEBT_CATEGORIES, DEDUCTIBLE_CATEGORIES, RENT_CATEGORIES } from './categories'
import { addDays, addMonthsTo, monthOf } from './dates'
import type { Database } from './db'
import { isSheltered, taxableGains, taxTreatment } from './investments'

export function getCashFlow(db: Database, from: IsoDate, to: IsoDate): CashFlow {
  const categories = new Map<string, Category>(listCategories(db).map((c) => [c.id, c]))
  const byMonth = new Map(db.all<{ month: string; income: number; expenses: number }>(`
    SELECT substr(date, 1, 7) AS month, SUM(CASE WHEN category_kind = 'income' THEN amount ELSE 0 END) AS income, SUM(CASE WHEN category_kind = 'expense' THEN -amount ELSE 0 END) AS expenses
    FROM counted WHERE date BETWEEN ? AND ? GROUP BY month`, from, to).map((m) => [m.month, m]))
  const months: CashFlow['months'] = []
  for (let month = monthOf(from); month <= monthOf(to); month = addMonthsTo(month, 1)) months.push(byMonth.get(month) ?? { month, income: 0, expenses: 0 })
  return {
    months,
    byCategory: db.all<{ id: string; total: number; count: number }>(`
      SELECT category_id AS id, SUM(CASE WHEN category_kind = 'income' THEN amount ELSE -amount END) AS total, COUNT(*) AS count
      FROM counted WHERE date BETWEEN ? AND ? GROUP BY category_id ORDER BY total DESC`, from, to)
      .map(({ id, total, count }) => ({ category: categories.get(id)!, total, count })),
    byMerchant: db.all(`
      SELECT merchant, SUM(-amount) AS total, COUNT(*) AS count FROM counted
      WHERE category_kind = 'expense' AND date BETWEEN ? AND ? GROUP BY merchant HAVING SUM(-amount) > 0 ORDER BY total DESC`, from, to)
  }
}

function debtType(kind: string, subtype: string): Debt['type'] {
  if (kind === 'credit') return 'credit card'
  if (/student/i.test(subtype)) return 'student loan'
  if (/mortgage|home equity/i.test(subtype)) return 'mortgage'
  if (/auto/i.test(subtype)) return 'auto loan'
  return 'other'
}

export function listDebts(db: Database): Debt[] {
  return db.all<{ accountId: string; name: string; kind: string; subtype: string; balance: number; creditLimit: number | null; apr: number | null; minimumPayment: number | null
    nextDueDate: string | null; isOverdue: number | null; originalPrincipal: number | null; ytdInterest: number | null }>(`
    SELECT a.id AS accountId, COALESCE(a.user_name, a.name) AS name, a.kind, a.subtype, a.balance, a.credit_limit AS creditLimit, l.apr, l.minimum_payment AS minimumPayment,
      l.next_due_date AS nextDueDate, l.is_overdue AS isOverdue, l.original_principal AS originalPrincipal, l.ytd_interest AS ytdInterest
    FROM accounts a LEFT JOIN liabilities l ON l.account_id = a.id
    WHERE a.hidden = 0 AND (a.kind IN ('credit', 'loan') OR a.balance < 0 AND a.kind <> 'cash') ORDER BY a.balance`)
    .map(({ kind, subtype, balance, isOverdue, ...d }) => ({ ...d, type: debtType(kind, subtype), owed: Math.max(-balance, 0), isOverdue: isOverdue === 1 }))
}

const LOANS: [categoryId: string, type: UnseenLoan['type']][] = [['mortgage', 'mortgage'], ['auto-payment', 'auto loan'], ['student-loans', 'student loan'], ['loan-payment', 'other']]
/** Loans the owner pays from an account here, while the loan itself is not here. */
export function listUnseenLoans(db: Database, today: IsoDate): UnseenLoan[] {
  const known = new Set(db.all<{ kind: string; subtype: string }>("SELECT kind, subtype FROM accounts WHERE kind = 'loan'").map((a) => debtType(a.kind, a.subtype)))
  const ignored = JSON.parse(db.getMeta('loans_ignored') ?? '[]') as string[]
  return LOANS.filter(([, type]) => !known.has(type) && !ignored.includes(type)).flatMap(([categoryId, type]) => {
    const last = db.get<{ merchant: string; date: IsoDate; paid: number }>(
      'SELECT merchant, date, -amount AS paid FROM counted WHERE category_id = ? AND amount < 0 AND date > ? ORDER BY date DESC LIMIT 1', categoryId, addDays(today, -120))
    return last ? [{ type, ...last }] : []
  })
}

const inList = (ids: string[]): string => ids.map((id) => `'${id}'`).join(', ')

export function getTaxFacts(db: Database, year: number): TaxFacts {
  const from = `${year}-01-01`
  const to = `${year}-12-31`
  const categories = new Map(listCategories(db).map((c) => [c.id, c]))
  // Money inside investment accounts is read from their activity, so their bank rows are left out here.
  const totals = new Map(db.all<{ id: string; total: number }>(`
    SELECT c.category_id AS id, SUM(c.amount) AS total FROM counted c JOIN accounts a ON a.id = c.account_id
    WHERE a.kind <> 'investment' AND c.date BETWEEN ? AND ? GROUP BY c.category_id`, from, to).map((t) => [t.id, t.total]))
  const total = (id: string): number => totals.get(id) ?? 0
  const invested = { interest: 0, dividend: 0 }
  for (const row of db.all<{ type: 'interest' | 'dividend'; subtype: string; amount: number }>(`
    SELECT v.type, a.subtype, v.amount FROM activity v JOIN accounts a ON a.id = v.account_id
    WHERE a.hidden = 0 AND v.type IN ('interest', 'dividend') AND v.date BETWEEN ? AND ?`, from, to)) {
    if (!isSheltered(row.subtype)) invested[row.type] += row.amount
  }
  const loanInterest = db.all<{ subtype: string; amount: number }>(
    'SELECT a.subtype, y.amount FROM yearly_interest y JOIN accounts a ON a.id = y.account_id WHERE a.hidden = 0 AND y.year = ?', year)
  const interestOn = (pattern: RegExp): number => loanInterest.filter((l) => pattern.test(l.subtype)).reduce((sum, l) => sum + l.amount, 0)
  const gains = taxableGains(db, year)
  return {
    year, netWages: total('paychecks'), interest: total('interest') + invested.interest, dividends: total('dividends') + invested.dividend,
    realizedShortTerm: gains.shortTerm, realizedLongTerm: gains.longTerm, gainsIncomplete: gains.incomplete,
    mortgageInterest: interestOn(/mortgage|home equity/i), studentLoanInterest: interestOn(/student/i), taxPayments: -total('taxes') || 0,
    deductibleSpending: DEDUCTIBLE_CATEGORIES.filter((id) => total(id) < 0).map((id) => ({ category: categories.get(id)!, total: -total(id) }))
  }
}

/** The yearly gross pay that would leave this much after tax and 401(k) saving. */
function grossUp(net: number, settings: Settings, year: number): number {
  let low = net
  let high = net * 3
  for (let i = 0; i < 40; i++) {
    const gross = (low + high) / 2
    const pretax = gross * settings.retirementContributionRate
    const tax = estimateTax({
      year, filingStatus: settings.filingStatus, wages: [gross], pretaxContributions: pretax, interest: 0, otherIncome: 0, shortTermGains: 0, longTermGains: 0,
      qualifiedDividends: 0, socialSecurityBenefits: 0, itemizedDeductions: 0, stateRate: settings.stateTaxRate, inflation: 0.025
    }).total
    if (gross - pretax - tax < net) low = gross
    else high = gross
  }
  return Math.round(high / 100) * 100
}

const SEED_MONTHS = 6

export function getPlanSeed(db: Database, settings: Settings, today: IsoDate): PlanSeed {
  const thisMonth = monthOf(today)
  const { first } = db.get<{ first: IsoDate | null }>('SELECT MIN(date) AS first FROM transactions')!
  const months = Array.from({ length: SEED_MONTHS }, (_, i) => addMonthsTo(thisMonth, i - SEED_MONTHS)).filter((m) => first !== null && `${m}-01` >= first)
  const count = months.length
  const range = [`${months[0] ?? thisMonth}-01`, `${addMonthsTo(thisMonth, -1)}-31`] as const
  const monthly = (condition: string): number =>
    count ? db.get<{ total: number }>(`SELECT COALESCE(SUM(amount), 0) AS total FROM counted WHERE ${condition} AND date BETWEEN ? AND ?`, ...range)!.total / 100 / count : 0
  const netPay = monthly("category_id = 'paychecks'")

  const start = { cash: 0, taxable: 0, taxableBasis: 0, pretax: 0, roth: 0, otherAssets: 0 }
  for (const a of db.all<{ id: string; kind: string; subtype: string; balance: number }>('SELECT id, kind, subtype, balance FROM accounts WHERE hidden = 0')) {
    const dollars = a.balance / 100
    if (a.kind === 'cash') start.cash += dollars
    // Below zero it is money owed, which listDebts has.
    else if (a.balance <= 0) continue
    else if (a.kind === 'investment') {
      const treatment = taxTreatment(a.subtype)
      start[treatment] += dollars
      if (treatment === 'taxable') {
        // Cash and holdings without a basis count as bought at today's value, so they add no gains tax.
        const { gain } = db.get<{ gain: number }>('SELECT COALESCE(SUM(value - COALESCE(cost_basis, value)), 0) AS gain FROM holdings WHERE account_id = ?', a.id)!
        start.taxableBasis += dollars - gain / 100
      }
    } else start.otherAssets += dollars
  }

  const debts = listDebts(db).filter((d) => d.owed > 0).map((d) => {
    // What the owner really pays toward a card each month says more than its minimum.
    const { paid } = db.get<{ paid: number }>(`
      SELECT COALESCE(SUM(amount), 0) AS paid FROM transactions WHERE account_id = ? AND is_split = 0 AND category_id IN ('credit-card-payment', 'transfer') AND amount > 0 AND date BETWEEN ? AND ?`,
    d.accountId, ...range)!
    const minimum = d.minimumPayment ?? Math.max(d.owed * 0.02, 2500)
    return { id: d.accountId, name: d.name, balance: d.owed / 100, rate: d.apr ?? 0, monthlyPayment: Math.round(Math.max(minimum, count ? paid / count : 0)) / 100 }
  })
  if (start.cash < 0) {
    debts.push({ id: 'overdrawn', name: 'Overdrawn accounts', balance: -start.cash, rate: 0, monthlyPayment: -start.cash })
    start.cash = 0
  }
  const cents = (dollars: number): number => Math.round(dollars * 100) / 100
  const yearlyNet = netPay * 12
  return {
    start: { cash: cents(start.cash), taxable: cents(start.taxable), taxableBasis: cents(start.taxableBasis), pretax: cents(start.pretax), roth: cents(start.roth), otherAssets: cents(start.otherAssets), debts },
    salary: settings.grossSalary !== null ? settings.grossSalary / 100 : yearlyNet > 0 ? grossUp(yearlyNet, settings, Number(today.slice(0, 4))) : null,
    monthlySpending: cents(Math.max(-monthly(`category_kind = 'expense' AND category_id NOT IN (${inList([...RENT_CATEGORIES, ...DEBT_CATEGORIES])})`), 0)),
    monthlyRent: cents(Math.max(-monthly(`category_id IN (${inList(RENT_CATEGORIES)})`), 0)),
    birthYear: settings.birthYear, filingStatus: settings.filingStatus, stateTaxRate: settings.stateTaxRate
  }
}
