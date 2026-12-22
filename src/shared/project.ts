/**
 * Projects a life plan year by year. Pure, no I/O.
 *
 * Each year runs in this order:
 *  1. Growth. Every balance from last year grows. Money added this year starts growing next year.
 *  2. Homes with this selling age are sold. The mortgage and 6% selling costs come out of the price.
 *  3. Income: salary, partner, side income, Social Security, windfalls, and required 401(k) withdrawals.
 *  4. 401(k) contribution, up to the yearly limit, and the employer match.
 *  5. Homes are bought and debts paid off, if cash, taxable investments, windfalls and sale money cover it.
 *     If they don't, it does not happen and the year says how much was missing.
 *  6. Costs: living, rent, property tax, upkeep, twelve mortgage payments, twelve debt payments, children, one-offs.
 *  7. Taxes on the income above.
 *  8. Money left over goes, in order, to investMore, the invested share of a windfall, the rest of the windfall as
 *     cash, Roth, the emergency fund, and then investments and cash by `investLeftover`.
 *  9. Money missing comes from cash, then taxable investments, then before 60 from Roth contributions, 401(k) and
 *     Roth growth, and from 60 on from 401(k) then Roth. Each sale or withdrawal is made large enough to pay its own tax.
 * 10. Whatever is still missing is `shortfall`.
 */
import type { Assumptions, OutcomeRange, Plan, PlanBalances, PlanEvent, PlanSeed, PlanYear, Projection, Scenario, Simulation, Uncertainty } from './plan'
import { retirementContributionLimit, taxParts, taxTable, type TaxAmounts, type TaxTable } from './tax'

const SELLING_COSTS = 0.06
const EARLY_WITHDRAWAL_PENALTY = 0.1
/** The rule is 59 and a half. Years here are whole, so the first full year without a penalty is 60. */
const PENALTY_FREE_AGE = 60
/** Mortgage interest is deductible on this much of the loan, and property tax up to this much a year. */
const DEDUCTIBLE_LOAN = 750_000
const DEDUCTIBLE_PROPERTY_TAX = 10_000
const SAFE_WITHDRAWAL = 0.04
const HALF_CENT = 0.005

/** IRS Publication 590-B, table III (Uniform Lifetime), from age 72. The last entry covers 120 and over. */
const LIFETIME_DIVISORS = [
  27.4, 26.5, 25.5, 24.6, 23.7, 22.9, 22.0, 21.1, 20.2, 19.4, 18.5, 17.7, 16.8, 16.0, 15.2, 14.4, 13.7, 12.9, 12.2, 11.5, 10.8, 10.1, 9.5, 8.9, 8.4,
  7.8, 7.3, 6.8, 6.4, 6.0, 5.6, 5.2, 4.9, 4.6, 4.3, 4.1, 3.9, 3.7, 3.5, 3.4, 3.3, 3.1, 3.0, 2.9, 2.8, 2.7, 2.5, 2.3, 2.0
]

type EventOf<T extends PlanEvent['type']> = Extract<PlanEvent, { type: T }>
type BuyHome = EventOf<'buyHome'>

/** The payment that clears a loan in equal monthly amounts. */
export function monthlyPayment(principal: number, yearlyRate: number, years: number): number {
  const months = years * 12, r = yearlyRate / 12
  return r === 0 ? principal / months : (principal * r) / (1 - (1 + r) ** -months)
}

/** Payment, total interest and time to clear, with an extra amount paid every month. */
export function loanCost(principal: number, yearlyRate: number, years: number, extraMonthly: number): { payment: number; interest: number; years: number } {
  const payment = monthlyPayment(principal, yearlyRate, years)
  const loan: Loan = { balance: principal, monthlyRate: yearlyRate / 12, payment: payment + extraMonthly }
  let interest = 0, taken = 0
  while (loan.balance > 0 && taken < years) { interest += payLoanForYear(loan).interest; taken++ }
  return { payment, interest, years: taken }
}

interface Loan { balance: number; monthlyRate: number; payment: number }

/** Twelve monthly payments. Interest the payment does not cover is added to the balance. */
function payLoanForYear(loan: Loan): { interest: number; principal: number } {
  let interest = 0, principal = 0
  for (let month = 0; month < 12 && loan.balance > 0; month++) {
    const charged = loan.balance * loan.monthlyRate
    const reduced = loan.payment - charged >= loan.balance - HALF_CENT ? loan.balance : loan.payment - charged
    interest += charged
    principal += reduced
    loan.balance -= reduced
  }
  return { interest, principal }
}

/** The plan with one scenario's changes applied. `scenarioId` null is the plan itself. */
export function applyScenario(plan: Plan, scenarioId: string | null): { assumptions: Assumptions; events: PlanEvent[] } {
  const scenario: Scenario | undefined = scenarioId === null ? undefined : plan.scenarios.find((s) => s.id === scenarioId)
  return {
    assumptions: { ...plan.assumptions, ...scenario?.changes },
    events: plan.events.map((e) => { const on = scenario?.events[e.id] ?? e.enabled; return on === e.enabled ? e : { ...e, enabled: on } })
  }
}

/** "Make this my plan". */
export function adoptScenario(plan: Plan, scenarioId: string): Plan {
  return { ...plan, ...applyScenario(plan, scenarioId), scenarios: plan.scenarios.filter((s) => s.id !== scenarioId) }
}

/** Events made for a what-if carry this at the start of their id, so they can go when the what-if goes. */
export const WHAT_IF_EVENT = 'what-if:'

export function deleteScenario(plan: Plan, scenarioId: string): Plan {
  const used = plan.scenarios.find((s) => s.id === scenarioId)?.events ?? {}
  const scenarios = plan.scenarios.filter((s) => s.id !== scenarioId)
  const madeForIt = (e: PlanEvent) => !e.enabled && e.id.startsWith(WHAT_IF_EVENT) && e.id in used && !scenarios.some((s) => e.id in s.events)
  return { ...plan, scenarios, events: plan.events.filter((e) => !madeForIt(e)) }
}

/** Everything about a year that does not depend on how the markets did before it. */
interface YearInputs {
  age: number
  year: number
  toToday: number
  table: TaxTable
  investmentReturn: number
  salary: number
  pretax: number
  pretaxLimit: number
  employerMatch: number
  partner: number
  taxableIncome: number
  untaxedIncome: number
  socialSecurity: number
  windfalls: number
  taxableWindfalls: number
  windfallInvested: number
  windfallKept: number
  living: number
  investMore: number
  roth: number
  rent: number
  children: number
  oneTime: number
  buys: { event: BuyHome; price: number }[]
  payOffs: EventOf<'payOffDebt'>[]
  requiredWithdrawalDivisor: number | null
  events: PlanYear['events']
}

interface Compiled { assumptions: Assumptions; startAge: number; start: Plan['start']; years: YearInputs[] }

function returnsByYear(events: PlanEvent[], startAge: number, count: number, normal: number): number[] {
  const returns = Array.from({ length: count }, () => normal)
  for (const e of events) {
    if (e.type !== 'marketCrash' || e.age < startAge) continue
    const at = e.age - startAge, drop = Math.min(0.99, Math.max(0, e.drop))
    if (at < count) returns[at] = -drop
    for (let i = 1; i <= e.recoveryYears && at + i < count; i++) returns[at + i] = (1 / (1 - drop)) ** (1 / e.recoveryYears) - 1
  }
  return returns
}

function compile(plan: Plan, scenarioId: string | null): Compiled {
  const { assumptions: a, events: all } = applyScenario(plan, scenarioId)
  const events = all.filter((e) => e.enabled)
  const { startAge, startYear } = plan
  const count = Math.max(1, a.endAge - startAge + 1)
  const returns = returnsByYear(events, startAge, count, a.investmentReturn)
  const birthYear = startYear - startAge
  const firstRequiredAge = birthYear >= 1960 ? 75 : 73

  const years = returns.map((investmentReturn, i): YearInputs => {
    const age = startAge + i, year = startYear + i
    const inflated = (1 + a.inflation) ** i
    /** An event's amount rises with inflation until it starts, then by its own growth. */
    const amount = (value: number, from: number, growth: number) => {
      const begins = Math.max(from, startAge) - startAge
      return value * (1 + a.inflation) ** begins * (1 + growth) ** (i - begins)
    }
    const retired = age >= a.retirementAge
    const out: YearInputs = {
      age, year, toToday: 1 / inflated, investmentReturn, table: taxTable(year, a.filingStatus, a.inflation),
      salary: a.salary * (1 + a.salaryGrowth) ** i, pretax: 0, pretaxLimit: retirementContributionLimit(year, age, a.inflation), employerMatch: 0, partner: 0, taxableIncome: 0, untaxedIncome: 0, socialSecurity: 0,
      windfalls: 0, taxableWindfalls: 0, windfallInvested: 0, windfallKept: 0,
      living: 0, investMore: 0, roth: 0, rent: a.monthlyRent * 12 * (1 + a.rentGrowth) ** i, children: 0, oneTime: 0,
      buys: [], payOffs: [], requiredWithdrawalDivisor: age >= firstRequiredAge ? LIFETIME_DIVISORS[Math.min(age - 72, LIFETIME_DIVISORS.length - 1)]! : null, events: []
    }
    let everyday = a.monthlySpending * 12 * (1 + a.spendingGrowth) ** i
    let changes = 0, onBreak = false, salaryFrom = -1
    for (const e of events) {
      const now = e.age === age, started = age >= e.age
      const running = started && !('endAge' in e && e.endAge !== null && age >= e.endAge)
      if (now) out.events.push({ id: e.id, name: e.name, type: e.type })
      switch (e.type) {
        case 'buyHome': if (now) out.buys.push({ event: e, price: e.price * inflated }); break
        case 'payOffDebt': if (now) out.payOffs.push(e); break
        case 'newSalary': if (started && e.age > salaryFrom) { salaryFrom = e.age; out.salary = amount(e.salary, e.age, e.growth) } break
        case 'breakFromWork': if (started && age < e.age + e.years) onBreak = true; break
        case 'extraIncome': if (running) { if (e.taxable) out.taxableIncome += amount(e.perYear, e.age, e.growth); else out.untaxedIncome += amount(e.perYear, e.age, e.growth) } break
        case 'windfall': if (now) {
          const value = e.amount * inflated
          out.windfalls += value
          if (e.taxable) out.taxableWindfalls += value
          out.windfallInvested += value * e.investShare
          out.windfallKept += value * (1 - e.investShare)
        } break
        case 'investMore': if (running && !(e.endAge === null && retired)) out.investMore += amount(e.monthly * 12, e.age, e.growth); break
        case 'spendingChange': if (running) changes += amount(e.monthly * 12, e.age, e.growth); break
        case 'oneTimeCost': if (now) out.oneTime += e.amount * inflated; break
        case 'child': {
          const childAge = age - e.age
          if (childAge >= 0 && childAge < e.untilAge) out.children += e.monthly * 12 * inflated
          if (childAge >= 18 && childAge < 18 + e.collegeYears) out.children += e.collegePerYear * inflated
          break
        }
        case 'marry': if (started) {
          out.table = taxTable(year, 'married', a.inflation)
          if (age < e.partnerRetireAge) out.partner += amount(e.partnerSalary, e.age, e.partnerGrowth)
          everyday += e.partnerMonthlySpending * 12 * inflated
          if (now) out.windfalls += e.partnerSavings * inflated
        } break
        case 'socialSecurity': if (started) out.socialSecurity += e.perYear * inflated; break
        case 'marketCrash': break
      }
    }
    if (retired || onBreak) out.salary = 0
    out.pretax = Math.min(out.salary * a.pretaxRate, out.pretaxLimit)
    out.employerMatch = Math.min(out.salary * a.employerMatchRate, out.pretax)
    out.roth = out.salary > 0 ? a.rothPerYear * inflated : 0
    const living = Math.max(0, everyday * (retired ? a.retirementSpendingShare : 1) + changes)
    out.investMore = Math.min(living, out.investMore)
    out.living = living - out.investMore
    return out
  })
  return { assumptions: a, startAge, start: plan.start, years }
}

/** `planned` is the value without luck. Upkeep follows it, because a boom does not make a roof cost more. */
interface Home { event: BuyHome; value: number; planned: number; loan: Loan }
interface State { cash: number; taxable: number; taxableBasis: number; pretax: number; roth: number; rothContributions: number; other: number; homes: Home[]; debts: (Loan & { id: string })[] }

function begin({ start }: Compiled): State {
  return {
    cash: Math.max(0, start.cash), taxable: Math.max(0, start.taxable), taxableBasis: start.taxableBasis, pretax: Math.max(0, start.pretax), roth: Math.max(0, start.roth),
    rothContributions: Math.max(0, start.roth), other: start.otherAssets, homes: [],
    debts: start.debts.map((d) => ({ id: d.id, balance: d.balance, monthlyRate: d.rate / 12, payment: d.monthlyPayment }))
  }
}

function balancesOf(state: State): PlanBalances {
  let homes = 0, mortgages = 0, debts = 0
  for (const h of state.homes) { homes += h.value; mortgages -= h.loan.balance }
  for (const d of state.debts) debts -= d.balance
  return { cash: state.cash, taxable: state.taxable, pretax: state.pretax, roth: state.roth, homes, other: state.other, mortgages, debts }
}
const sum = (b: PlanBalances) => b.cash + b.taxable + b.pretax + b.roth + b.homes + b.other + b.mortgages + b.debts

/**
 * Smallest amount up to `max` whose value after tax reaches `need`. Tax is made of straight pieces, so a bracketed
 * secant search (Illinois method) lands within a few steps. Rounds up, so the caller never ends a fraction short.
 */
function amountToNet(need: number, max: number, afterTax: (amount: number) => number): number {
  const most = afterTax(max) - need
  if (most <= 0) return max
  let low = 0, lowGap = -need, high = max, highGap = most, over = most, side = 0
  for (let i = 0; i < 80 && over > 0.001; i++) {
    const guess = i % 8 === 7 ? (low + high) / 2 : low - (lowGap * (high - low)) / (highGap - lowGap)
    const gap = afterTax(guess) - need
    if (gap >= 0) {
      high = guess; highGap = over = gap
      if (side === 1) lowGap /= 2
      side = 1
    } else {
      low = guess; lowGap = gap
      if (side === -1) highGap /= 2
      side = -1
    }
  }
  return high
}

/** Advances `s` by one year. The shocks multiply the year's growth factors for investments and homes; 1 leaves them as planned. */
function step(s: State, y: YearInputs, a: Assumptions, shock: number, homeShock: number): { year: PlanYear; regularCosts: number } {
  const pretaxAtStart = s.pretax
  const factor = Math.max(0, (1 + y.investmentReturn) * shock)
  const interest = s.cash * a.cashReturn
  const investmentGrowth = interest + (s.taxable + s.pretax + s.roth) * (factor - 1)
  s.cash += interest; s.taxable *= factor; s.pretax *= factor; s.roth *= factor
  let assetGrowth = s.other * a.inflation
  s.other += assetGrowth
  for (const h of s.homes) { const gain = h.value * ((1 + h.event.appreciation) * homeShock - 1); h.value += gain; assetGrowth += gain; h.planned *= 1 + h.event.appreciation }

  const home = { interest: 0, principal: 0, propertyTax: 0, upkeep: 0, downPayment: 0, buyingAndSelling: 0 }
  const debt = { interest: 0, principal: 0 }
  /** Costs that leave net worth for good. Loan principal, down payments and savings are not in here. */
  let spent = 0
  let homeSales = 0
  for (const h of s.homes.filter((h) => h.event.sellAge === y.age)) {
    const costs = h.value * SELLING_COSTS, net = h.value - costs - h.loan.balance
    spent += costs
    if (net >= 0) homeSales += net; else home.buyingAndSelling -= net
    s.homes.splice(s.homes.indexOf(h), 1)
  }

  const required = y.requiredWithdrawalDivisor === null ? 0 : Math.min(s.pretax, pretaxAtStart / y.requiredWithdrawalDivisor)
  s.pretax -= required

  const notAffordable: PlanYear['notAffordable'] = []
  let available = s.cash + s.taxable + y.windfalls + homeSales
  const afford = (event: PlanEvent, cost: number) => {
    if (cost > available + HALF_CENT) { notAffordable.push({ id: event.id, name: event.name, short: cost - available }); return false }
    available -= cost
    return true
  }
  for (const { event, price } of y.buys) {
    const down = price * event.downPayment, closing = price * event.closingCosts
    if (!afford(event, down + closing)) continue
    const borrowed = price - down
    s.homes.push({ event, value: price, planned: price, loan: { balance: borrowed, monthlyRate: event.mortgageRate / 12, payment: monthlyPayment(borrowed, event.mortgageRate, event.termYears) + event.extraMonthly } })
    home.downPayment += down
    home.buyingAndSelling += closing
    spent += closing
  }
  let paidOffHome = 0, paidOffDebt = 0
  for (const event of y.payOffs) {
    const mortgage = s.homes.find((h) => h.event.id === event.targetId)?.loan
    const loan = mortgage ?? s.debts.find((d) => d.id === event.targetId)
    if (!loan || loan.balance <= 0 || !afford(event, loan.balance)) continue
    if (mortgage) paidOffHome += loan.balance; else paidOffDebt += loan.balance
    loan.balance = 0
  }

  let deductibleInterest = 0
  for (const h of s.homes) {
    const share = Math.min(1, DEDUCTIBLE_LOAN / Math.max(1, h.loan.balance))
    const paid = payLoanForYear(h.loan)
    home.interest += paid.interest; home.principal += paid.principal
    deductibleInterest += paid.interest * share
    home.propertyTax += h.value * h.event.propertyTax
    home.upkeep += h.planned * h.event.upkeep
  }
  for (const d of s.debts) { const paid = payLoanForYear(d); debt.interest += paid.interest; debt.principal += paid.principal }
  const rent = s.homes.some((h) => h.event.replacesRent) ? 0 : y.rent
  const housing = home.interest + home.principal + home.propertyTax + home.upkeep
  const regularCosts = y.living + rent + housing + debt.interest + debt.principal + y.children
  const scheduledPrincipal = home.principal + debt.principal
  home.principal += paidOffHome; debt.principal += paidOffDebt
  const homeOut = housing + paidOffHome + home.downPayment + home.buyingAndSelling
  const debtOut = debt.interest + debt.principal
  const costs = y.living + rent + homeOut + debtOut + y.children + y.oneTime
  spent += y.living + rent + home.interest + home.propertyTax + home.upkeep + debt.interest + y.children + y.oneTime

  const income: TaxAmounts = {
    wages: [y.salary, y.partner], pretaxContributions: y.pretax, interest, otherIncome: y.taxableIncome + y.taxableWindfalls + required,
    shortTermGains: 0, longTermGains: 0, qualifiedDividends: 0, socialSecurityBenefits: y.socialSecurity,
    itemizedDeductions: deductibleInterest + Math.min(DEDUCTIBLE_PROPERTY_TAX, home.propertyTax), stateRate: a.stateTaxRate
  }
  const untouchedIncome = income.otherIncome
  let tax = taxParts(y.table, income), penalty = 0
  const gross = y.salary + y.partner
  const payTax = gross > 0 ? taxParts(y.table, { ...income, interest: 0, otherIncome: 0, socialSecurityBenefits: 0 }).total : 0
  const paycheck = { gross, pretax: y.pretax, tax: payTax, takeHome: gross - y.pretax - payTax }
  const other = y.taxableIncome + y.untaxedIncome
  const received = y.salary + y.partner + other + y.socialSecurity + y.windfalls + homeSales + required
  const takenFrom = { cash: 0, taxable: 0, pretax: required, roth: 0 }
  const savedTo = { cash: 0, taxable: 0, pretax: y.pretax, employerMatch: y.employerMatch, roth: 0 }
  let left = received - y.pretax - costs - tax.total

  if (left < 0) {
    takenFrom.cash = Math.min(s.cash, -left)
    s.cash -= takenFrom.cash
    left += takenFrom.cash
  }
  if (left < -1e-6) {
    /** Sells or withdraws enough to cover what is missing plus the tax it causes, and books both. */
    const draw = (max: number, apply: (amount: number) => void, penaltyRate: number): number => {
      if (left >= -1e-6 || max <= 0) return 0
      const before = tax.total
      const amount = amountToNet(-left, max, (x) => { apply(x); return x - (taxParts(y.table, income).total - before) - x * penaltyRate })
      apply(amount)
      tax = taxParts(y.table, income)
      penalty += amount * penaltyRate
      left += amount - (tax.total - before) - amount * penaltyRate
      return amount
    }
    const gainShare = s.taxable > 0 ? 1 - s.taxableBasis / s.taxable : 0
    takenFrom.taxable = draw(s.taxable, (x) => { income.longTermGains = x * gainShare }, 0)
    s.taxableBasis -= takenFrom.taxable * (1 - gainShare)
    s.taxable -= takenFrom.taxable

    let ordinary = untouchedIncome
    const drawOrdinary = (max: number, penaltyRate: number) => {
      const amount = draw(max, (x) => { income.otherIncome = ordinary + x }, penaltyRate)
      ordinary += amount
      income.otherIncome = ordinary
      return amount
    }
    const drawPretax = (penaltyRate: number) => { const x = drawOrdinary(s.pretax, penaltyRate); s.pretax -= x; takenFrom.pretax += x }
    const drawRoth = (max: number) => { const x = draw(max, () => {}, 0); s.roth -= x; s.rothContributions = Math.max(0, s.rothContributions - x); takenFrom.roth += x }
    if (y.age < PENALTY_FREE_AGE) {
      drawRoth(Math.min(s.roth, s.rothContributions))
      drawPretax(EARLY_WITHDRAWAL_PENALTY)
      const growth = drawOrdinary(s.roth, EARLY_WITHDRAWAL_PENALTY)
      s.roth -= growth
      takenFrom.roth += growth
    } else {
      drawPretax(0)
      drawRoth(s.roth)
    }
  }
  spent += tax.total + penalty

  let shortfall = 0
  if (left < -HALF_CENT) {
    shortfall = -left
    let unpaid = Math.min(scheduledPrincipal, Math.max(0, shortfall - spent))
    for (const loan of [...s.debts, ...s.homes.map((h) => h.loan)]) if (unpaid > 0) { loan.balance += unpaid; unpaid = 0 }
    spent -= Math.min(spent, shortfall)
  } else {
    let remaining = Math.max(0, left)
    const put = (to: 'cash' | 'taxable' | 'roth', wanted: number) => {
      const amount = Math.min(remaining, Math.max(0, wanted))
      savedTo[to] += amount
      remaining -= amount
    }
    put('taxable', y.investMore + y.windfallInvested)
    put('cash', y.windfallKept)
    put('roth', y.roth)
    put('cash', (regularCosts / 12) * a.emergencyMonths - s.cash - savedTo.cash)
    put('taxable', remaining * a.investLeftover)
    put('cash', remaining)
  }
  s.cash += savedTo.cash
  s.taxable += savedTo.taxable; s.taxableBasis += savedTo.taxable
  s.pretax += savedTo.pretax + savedTo.employerMatch
  s.roth += savedTo.roth; s.rothContributions += savedTo.roth

  const balances = balancesOf(s)
  const year: PlanYear = {
    year: y.year, age: y.age, toToday: y.toToday, balances, netWorth: sum(balances),
    homes: s.homes.map((h) => ({ id: h.event.id, value: h.value, owed: h.loan.balance })),
    moneyIn: { salary: y.salary, partner: y.partner, employerMatch: y.employerMatch, other, socialSecurity: y.socialSecurity, windfalls: y.windfalls, homeSales, withdrawals: takenFrom.cash + takenFrom.taxable + takenFrom.pretax + takenFrom.roth },
    moneyOut: { taxes: tax.total + penalty, living: y.living, rent, home: homeOut, debt: debtOut, children: y.children, oneTime: y.oneTime, saved: savedTo.cash + savedTo.taxable + savedTo.pretax + savedTo.employerMatch + savedTo.roth },
    investmentGrowth, shortfall, notAffordable,
    change: { earned: y.salary + y.partner + y.employerMatch + other + y.socialSecurity + y.windfalls, spent, assetGrowth },
    detail: { paycheck, taxes: { income: tax.ordinaryTax, gains: tax.capitalGainsTax, payroll: tax.payrollTax, state: tax.stateTax, earlyWithdrawal: penalty }, home, debt, savedTo, takenFrom },
    events: y.events
  }
  return { year, regularCosts }
}

/**
 * Savings without money that only changes places. From 73 or 75 on, the law makes people take money out of a 401(k).
 * What they don't need goes straight into other investments, which is neither spending savings nor new saving.
 */
export function newSavings({ detail: { savedTo, takenFrom } }: PlanYear): { invested: { taxable: number; pretax: number; employerMatch: number; roth: number }; cash: number; taken: { cash: number; taxable: number; pretax: number; roth: number } } {
  const moved = Math.min(takenFrom.pretax, savedTo.taxable + savedTo.roth + savedTo.cash)
  const toTaxable = Math.min(moved, savedTo.taxable), toCash = Math.min(moved - toTaxable, savedTo.cash), toRoth = moved - toTaxable - toCash
  return {
    invested: { taxable: savedTo.taxable - toTaxable, pretax: savedTo.pretax, employerMatch: savedTo.employerMatch, roth: savedTo.roth - toRoth },
    cash: savedTo.cash - toCash, taken: { ...takenFrom, pretax: takenFrom.pretax - moved }
  }
}

/** Pure and fast enough to run on every slider move. `scenarioId` null is the plan itself. */
export function project(plan: Plan, scenarioId: string | null): Projection {
  const compiled = compile(plan, scenarioId)
  const state = begin(compiled)
  const startNetWorth = sum(balancesOf(state))
  let runsOutAt: number | null = null, workOptionalAt: number | null = null, lifetimeTaxes = 0, lifetimeInterest = 0
  const years = compiled.years.map((inputs) => {
    const { year, regularCosts } = step(state, inputs, compiled.assumptions, 1, 1)
    const { cash, taxable, pretax, roth } = year.balances
    if (year.shortfall > 0) runsOutAt ??= year.age
    if ((cash + taxable + pretax + roth) * SAFE_WITHDRAWAL >= regularCosts) workOptionalAt ??= year.age
    lifetimeTaxes += year.moneyOut.taxes
    lifetimeInterest += year.detail.home.interest + year.detail.debt.interest
    return year
  })
  const last = years.at(-1)!
  const atRetirement = years.find((y) => y.age >= compiled.assumptions.retirementAge) ?? last
  return { startNetWorth, years, summary: { netWorthAtRetirement: atRetirement.netWorth, netWorthAtEnd: last.netWorth, runsOutAt, workOptionalAt, lifetimeTaxes, lifetimeInterest } }
}

function randomNumbers(seed: number): () => number {
  let t = seed >>> 0
  return () => {
    t = (t + 0x6d2b79f5) | 0
    let x = Math.imul(t ^ (t >>> 15), 1 | t)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** Yearly spread around the plan. Markets use `investmentVolatility` instead. */
export const SPREAD = { homes: 0.08, pay: 0.02, costs: 0.015 }
/** Chance each working year of losing the job, and the share of that year's salary lost with it. */
export const JOB_LOSS = { chance: 0.04, payLost: 0.5 }
const SAMPLES = 60

/** Where a simulated future stands against the plan. 1 is as planned. */
interface Drift { pay: number; costs: number; worked: number }

function drifted(y: YearInputs, a: Assumptions, d: Drift): YearInputs {
  const salary = y.salary * d.pay * d.worked
  const pretax = Math.min(salary * a.pretaxRate, y.pretaxLimit)
  const budget = (y.living + y.investMore) * d.costs, investMore = Math.min(budget, y.investMore)
  return {
    ...y, salary, pretax, employerMatch: Math.min(salary * a.employerMatchRate, pretax), partner: y.partner * d.pay,
    living: budget - investMore, investMore, rent: y.rent * d.costs, children: y.children * d.costs
  }
}

/**
 * Repeats the projection in random futures. Same seed, same answer, and the same luck for every scenario, so two
 * scenarios can be compared run for run.
 *
 * The plan's return is a compound return, which is the median of the random ones, so each year's growth factor is
 * the planned one times exp(sigma * z). That keeps the middle run on the plan's own line. The average of the yearly
 * returns is then higher than the planned return, as it is in real markets. `sigma` is chosen so that the spread of
 * yearly returns equals `investmentVolatility`. Runs come in pairs with opposite luck, which steadies the middle.
 *
 * Home values, pay and costs wander from the plan the same way, and a surprise in one year carries into the next.
 * A home is always bought at the planned price, since people buy what their budget allows. Its value wanders after that.
 * Each kind of luck is drawn on its own, so a bad market does not make a job loss more likely.
 */
export function simulate(plan: Plan, scenarioId: string | null, { runs, seed, vary }: { runs: number; seed: number; vary: Uncertainty }): Simulation {
  const compiled = compile(plan, scenarioId)
  const { assumptions, years } = compiled
  const spread = assumptions.investmentVolatility / Math.max(0.01, 1 + assumptions.investmentReturn)
  const sigma = vary.markets ? Math.sqrt(Math.log((1 + Math.sqrt(1 + 4 * spread * spread)) / 2)) : 0
  const random = randomNumbers(seed)
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
  const luck = years.map(() => ({ markets: 0, homes: 0, pay: 0, costs: 0, job: 0 }))
  const results = years.map(() => new Float64Array(runs))
  const samples: number[][] = [], ranOut: number[] = [], missed = new Map<string, { name: string; count: number }>()
  const asPlanned = !(vary.pay || vary.costs || vary.jobLoss)
  for (let run = 0; run < runs; run++) {
    const state = begin(compiled)
    const drift: Drift = { pay: 1, costs: 1, worked: 1 }
    let shortAt: number | null = null
    for (let i = 0; i < years.length; i++) {
      const l = luck[i]!, inputs = years[i]!
      if (run % 2) { l.markets *= -1; l.homes *= -1; l.pay *= -1; l.costs *= -1; l.job = 1 - l.job }
      else { l.markets = normal(); l.homes = normal(); l.pay = normal(); l.costs = normal(); l.job = random() }
      const homeShock = vary.homes ? Math.exp(SPREAD.homes * l.homes) : 1
      if (vary.pay) drift.pay *= Math.exp(SPREAD.pay * l.pay)
      if (vary.costs) drift.costs *= Math.exp(SPREAD.costs * l.costs)
      drift.worked = vary.jobLoss && l.job < JOB_LOSS.chance ? 1 - JOB_LOSS.payLost : 1
      const { year } = step(state, asPlanned ? inputs : drifted(inputs, assumptions, drift), assumptions, Math.exp(sigma * l.markets), homeShock)
      results[i]![run] = year.netWorth
      if (run < SAMPLES) (samples[run] ??= []).push(year.netWorth)
      if (year.shortfall > 0) shortAt ??= year.age
      for (const { id, name } of year.notAffordable) missed.set(id, { name, count: (missed.get(id)?.count ?? 0) + 1 })
    }
    if (shortAt !== null) ranOut.push(shortAt)
  }
  const at = (sorted: Float64Array, share: number) => {
    const position = share * (sorted.length - 1), below = Math.floor(position)
    return sorted[below]! + (sorted[Math.min(below + 1, sorted.length - 1)]! - sorted[below]!) * (position - below)
  }
  ranOut.sort((a, b) => a - b)
  return {
    runs, successRate: 1 - ranOut.length / runs, samples,
    years: results.map((values, i) => { values.sort(); const { age, year, toToday } = years[i]!; return { age, year, toToday, p10: at(values, 0.1), p50: at(values, 0.5), p90: at(values, 0.9) } }),
    runsOutAt: ranOut[Math.floor(ranOut.length / 2)] ?? null,
    missed: [...missed].map(([id, { name, count }]) => ({ id, name, share: count / runs }))
  }
}

/** Only the markets vary, and everything else goes as planned. */
export function outcomeRange(plan: Plan, scenarioId: string | null, options: { runs: number; seed: number }): OutcomeRange {
  const { years, successRate } = simulate(plan, scenarioId, { ...options, vary: { markets: true, homes: false, pay: false, costs: false, jobLoss: false } })
  return { years: years.map(({ age, p10, p50, p90 }) => ({ age, p10, p50, p90 })), successRate }
}

const roundTo = (value: number, unit: number) => Math.round(value / unit) * unit

/** Late in the year there is little of it left to plan, so the plan starts with the next one. */
export function firstPlanYear(today: string): number {
  return Number(today.slice(0, 4)) + (Number(today.slice(5, 7)) >= 7 ? 1 : 0)
}

/** The plan as it stands today: starting from what the accounts hold now, unless the owner typed their own starting point. */
export function planFromToday(plan: Plan, start: Plan['start'], today: string): Plan {
  if (!plan.followsAccounts) return plan
  const startYear = Math.max(plan.startYear, firstPlanYear(today))
  return { ...plan, start, startYear, startAge: Math.min(plan.assumptions.endAge, plan.startAge + startYear - plan.startYear) }
}

/** Defaults the owner can change. The what-ifs are there so the first screen already answers something. */
export function newPlan(seed: PlanSeed, options: { id: string; name: string; startYear: number }): Plan {
  const startAge = Math.min(100, Math.max(0, options.startYear - (seed.birthYear ?? options.startYear - 30)))
  const salary = roundTo(seed.salary ?? 60_000, 500)
  const homeAge = Math.max(32, startAge + 3)
  const inheritAge = Math.max(50, startAge + 10)
  const scenario = (id: string, name: string, eventId: string): Scenario => ({ id, name, shown: false, changes: {}, events: { [WHAT_IF_EVENT + eventId]: true } })
  return {
    id: options.id, name: options.name, startYear: options.startYear, startAge, followsAccounts: true, start: seed.start,
    assumptions: {
      retirementAge: Math.max(65, startAge), endAge: Math.min(120, Math.max(95, startAge + 5)), filingStatus: seed.filingStatus, stateTaxRate: seed.stateTaxRate, inflation: 0.025,
      salary, salaryGrowth: 0.03, monthlySpending: roundTo(seed.monthlySpending, 10), spendingGrowth: 0.025, monthlyRent: roundTo(seed.monthlyRent, 5), rentGrowth: 0.03, retirementSpendingShare: 0.85,
      investmentReturn: 0.07, investmentVolatility: 0.16, cashReturn: 0.025, pretaxRate: 0.06, employerMatchRate: 0.04, rothPerYear: 0, investLeftover: 0.8, emergencyMonths: 6
    },
    events: [
      { id: 'social-security', type: 'socialSecurity', name: 'Social Security', age: Math.max(67, startAge), enabled: true, perYear: Math.min(48_000, roundTo(salary * 0.35, 500)) },
      { id: WHAT_IF_EVENT + 'invest-more', type: 'investMore', name: 'Invest more', age: startAge, enabled: false, monthly: 500, growth: 0.025, endAge: null },
      { id: WHAT_IF_EVENT + 'buy-home', type: 'buyHome', name: 'Buy a home', age: homeAge, enabled: false, price: Math.max(150_000, roundTo(salary * 4, 10_000)), downPayment: 0.1, closingCosts: 0.03, mortgageRate: 0.063, termYears: 30, extraMonthly: 0, propertyTax: 0.011, upkeep: 0.01, appreciation: 0.03, replacesRent: true, sellAge: null },
      { id: WHAT_IF_EVENT + 'inheritance', type: 'windfall', name: 'Inheritance', age: inheritAge, enabled: false, amount: 150_000, taxable: false, investShare: 1 }
    ],
    scenarios: [
      { ...scenario('what-if-invest', 'Invest $500 more a month', 'invest-more'), shown: true },
      scenario('what-if-home', `Buy a home at ${homeAge}`, 'buy-home'),
      scenario('what-if-inherit', `Inherit $150K at ${inheritAge}`, 'inheritance')
    ]
  }
}
