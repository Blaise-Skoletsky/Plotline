import { describe, expect, test } from 'vitest'
import { assumptionsSchema, planEventSchema, planSchema, type Assumptions, type Plan, type PlanEvent, type PlanSeed, type PlanStart, type PlanYear } from './plan'
import { adoptScenario, deleteScenario, loanCost, monthlyPayment, newPlan, newSavings, outcomeRange, planFromToday, project, simulate } from './project'

const nothing: Assumptions = {
  retirementAge: 65, endAge: 60, filingStatus: 'single', stateTaxRate: 0, inflation: 0, salary: 0, salaryGrowth: 0, monthlySpending: 0, spendingGrowth: 0,
  monthlyRent: 0, rentGrowth: 0, retirementSpendingShare: 1, investmentReturn: 0, investmentVolatility: 0.16, cashReturn: 0, pretaxRate: 0, employerMatchRate: 0,
  rothPerYear: 0, investLeftover: 0, emergencyMonths: 0
}
const empty: PlanStart = { cash: 0, taxable: 0, taxableBasis: 0, pretax: 0, roth: 0, otherAssets: 0, debts: [] }
function plan(assumptions: Partial<Assumptions> = {}, events: PlanEvent[] = [], start: Partial<PlanStart> = {}, startAge = 30): Plan {
  return { id: 'p', name: 'Test', startYear: 2027, startAge, followsAccounts: false, start: { ...empty, ...start }, assumptions: { ...nothing, ...assumptions }, events, scenarios: [] }
}
const home: Extract<PlanEvent, { type: 'buyHome' }> = {
  id: 'home', name: 'Home', type: 'buyHome', age: 30, enabled: true, price: 400_000, downPayment: 0.2, closingCosts: 0, mortgageRate: 0.06, termYears: 30, extraMonthly: 0,
  propertyTax: 0, upkeep: 0, appreciation: 0, replacesRent: true, sellAge: null
}
const at = (years: PlanYear[], age: number) => years.find((y) => y.age === age)!
const total = (parts: Record<string, number>) => Object.values(parts).reduce((sum, v) => sum + v, 0)

const seed: PlanSeed = {
  start: { cash: 18_000, taxable: 12_000, taxableBasis: 10_000, pretax: 21_000, roth: 6_000, otherAssets: 9_000, debts: [{ id: 'car', name: 'Car loan', balance: 14_000, rate: 0.065, monthlyPayment: 330 }] },
  salary: 85_000, monthlySpending: 2_400, monthlyRent: 1_600, birthYear: 2000, filingStatus: 'single', stateTaxRate: 0.045
}
const starter = () => newPlan(seed, { id: 'p', name: 'My plan', startYear: 2027 })

/** Both sums from the PlanYear comment, plus no balance below zero, for every year. */
function expectBooksToBalance(p: Plan, scenarioId: string | null = null) {
  const { years, startNetWorth } = project(p, scenarioId)
  let before = startNetWorth
  for (const y of years) {
    const { cash, taxable, pretax, roth, homes, other, mortgages, debts } = y.balances
    const label = `age ${y.age}`
    expect(Math.abs(y.netWorth - (cash + taxable + pretax + roth + homes + other + mortgages + debts)), label).toBeLessThan(0.005)
    expect(Math.abs(y.netWorth - before - (y.change.earned - y.change.spent + y.investmentGrowth + y.change.assetGrowth)), `${label} net worth`).toBeLessThan(0.005)
    expect(Math.abs(total(y.moneyIn) + y.shortfall - total(y.moneyOut)), `${label} budget`).toBeLessThan(0.005)
    expect(Math.abs(total(y.detail.taxes) - y.moneyOut.taxes), `${label} taxes`).toBeLessThan(0.005)
    expect(Math.abs(total(y.detail.home) - y.moneyOut.home), `${label} home`).toBeLessThan(0.005)
    expect(Math.abs(total(y.detail.savedTo) - y.moneyOut.saved), `${label} saved`).toBeLessThan(0.005)
    expect(Math.min(cash, taxable, pretax, roth, y.shortfall), `${label} below zero`).toBeGreaterThanOrEqual(-1e-6)
    expect(Math.max(mortgages, debts), `${label} loans`).toBeLessThanOrEqual(1e-6)
    before = y.netWorth
  }
}

describe('growth', () => {
  test('money left alone compounds', () => {
    const { years } = project(plan({ investmentReturn: 0.07 }, [], { taxable: 100_000, taxableBasis: 100_000 }), null)
    expect(years).toHaveLength(31)
    expect(years.at(-1)!.netWorth).toBeCloseTo(100_000 * 1.07 ** 31, 2)
  })

  test('a market crash drops prices and is back where it was after the recovery', () => {
    const crash: PlanEvent = { id: 'c', name: 'Crash', type: 'marketCrash', age: 40, enabled: true, drop: 0.35, recoveryYears: 4 }
    const { years } = project(plan({ investmentReturn: 0.06 }, [crash], { roth: 100_000 }), null)
    const before = at(years, 39).netWorth
    expect(at(years, 40).netWorth).toBeCloseTo(before * 0.65, 2)
    expect(at(years, 43).netWorth).toBeLessThan(before)
    expect(at(years, 44).netWorth).toBeCloseTo(before, 2)
    expect(at(years, 45).netWorth).toBeCloseTo(before * 1.06, 2)
  })

  test('toToday undoes inflation', () => {
    const { years } = project(plan({ inflation: 0.03, investmentReturn: 0.03 }, [], { roth: 50_000 }), null)
    const y = at(years, 50)
    expect(y.netWorth * y.toToday).toBeCloseTo(50_000 * 1.03, 2)
  })
})

describe('homes and debts', () => {
  test('a mortgage follows the standard amortization formula and ends on time', () => {
    const { years, summary } = project(plan({}, [home], { cash: 1_000_000 }), null)
    // $320,000 at 6% for 30 years is $1,918.56 a month.
    expect(monthlyPayment(320_000, 0.06, 30)).toBeCloseTo(1_918.56, 2)
    expect(at(years, 30).moneyOut.home).toBeCloseTo(80_000 + 12 * 1_918.5617, 1)
    const payments = 120, r = 0.005
    const owed = 320_000 * (1 + r) ** payments - 1_918.561681 * (((1 + r) ** payments - 1) / r)
    expect(at(years, 39).balances.mortgages).toBeCloseTo(-owed, 0)
    expect(at(years, 58).balances.mortgages).toBeLessThan(-1)
    expect(at(years, 59).balances.mortgages).toBeCloseTo(0, 2)
    expect(summary.lifetimeInterest).toBeCloseTo(1_918.561681 * 360 - 320_000, 0)
  })

  test('the loan summary agrees with the projection', () => {
    const { payment, interest, years } = loanCost(320_000, 0.06, 30, 500)
    const { summary } = project(plan({ endAge: 90 }, [{ ...home, extraMonthly: 500 }], { cash: 1_000_000 }), null)
    expect(payment).toBeCloseTo(1_918.56, 2)
    expect(interest).toBeCloseTo(summary.lifetimeInterest, 2)
    expect(years).toBeLessThan(21)
  })

  test('extra payments end the mortgage sooner and cost less interest', () => {
    const usual = project(plan({}, [home], { cash: 1_000_000 }), null)
    const extra = project(plan({}, [{ ...home, extraMonthly: 500 }], { cash: 1_000_000 }), null)
    expect(extra.summary.lifetimeInterest).toBeLessThan(usual.summary.lifetimeInterest - 100_000)
    expect(extra.years.findIndex((y) => y.balances.mortgages > -0.01)).toBeLessThan(usual.years.findIndex((y) => y.balances.mortgages > -0.01))
  })

  test('paying off a mortgage clears it that year and saves the rest of the interest', () => {
    const payOff: PlanEvent = { id: 'x', name: 'Pay it off', type: 'payOffDebt', age: 40, enabled: true, targetId: 'home' }
    const usual = project(plan({}, [home], { cash: 1_000_000 }), null)
    const early = project(plan({}, [home, payOff], { cash: 1_000_000 }), null)
    expect(at(early.years, 39).balances.mortgages).toBeLessThan(-250_000)
    expect(at(early.years, 40).balances.mortgages).toBe(0)
    expect(at(early.years, 41).moneyOut.home).toBe(0)
    expect(early.summary.lifetimeInterest).toBeLessThan(usual.summary.lifetimeInterest / 2)
  })

  test('a starting debt is paid monthly, or cleared at once', () => {
    const debts = [{ id: 'car', name: 'Car', balance: 12_000, rate: 0, monthlyPayment: 500 }]
    const { years } = project(plan({}, [], { cash: 50_000, debts }), null)
    expect([30, 31, 32].map((a) => at(years, a).balances.debts)).toEqual([-6_000, -0, -0].map((v) => expect.closeTo(v, 6)))
    const cleared = project(plan({}, [{ id: 'x', name: 'Clear', type: 'payOffDebt', age: 30, enabled: true, targetId: 'car' }], { cash: 50_000, debts }), null)
    expect(cleared.years[0]!.moneyOut.debt).toBe(12_000)
    expect(cleared.years[0]!.balances).toMatchObject({ cash: 38_000 })
  })

  test('rent stops while a home replaces it and comes back when the home is sold', () => {
    const { years } = project(plan({ monthlyRent: 1_000 }, [{ ...home, age: 35, sellAge: 40, appreciation: 0.05 }], { cash: 1_000_000 }), null)
    expect([34, 35, 39, 40].map((a) => at(years, a).moneyOut.rent)).toEqual([12_000, 0, 0, 12_000])
    const sale = at(years, 40)
    const price = 400_000 * 1.05 ** 5
    expect(sale.balances.homes).toBe(0)
    expect(sale.balances.mortgages).toBe(0)
    expect(sale.moneyIn.homeSales).toBeCloseTo(price * 0.94 + at(years, 39).balances.mortgages, 2)
  })

  test('equity counts in net worth, and swapping rent for a mortgage only costs what does not build it', () => {
    const p = plan({ monthlyRent: 1_500 }, [{ ...home, age: 31, appreciation: 0.03, propertyTax: 0.01, upkeep: 0.01 }], { cash: 1_000_000 })
    const { years } = project(p, null)
    const before = at(years, 31), y = at(years, 32), [owned] = y.homes
    expect(owned!.value - owned!.owed).toBeCloseTo(y.balances.homes + y.balances.mortgages, 6)
    expect(y.netWorth).toBeCloseTo(y.balances.cash + owned!.value - owned!.owed, 6)
    expect(y.moneyOut.rent).toBe(0)
    expect(before.homes[0]!.owed - owned!.owed).toBeCloseTo(y.detail.home.principal, 6)
    const { interest, propertyTax, upkeep } = y.detail.home
    expect(y.netWorth - before.netWorth).toBeCloseTo(before.homes[0]!.value * 0.03 - interest - propertyTax - upkeep, 6)
  })

  test('a down payment nobody can pay is reported and the home is not bought', () => {
    const { years } = project(plan({ monthlyRent: 1_000 }, [home], { cash: 60_000 }), null)
    expect(years[0]!.notAffordable).toEqual([{ id: 'home', name: 'Home', short: 20_000 }])
    expect(years[0]!.balances.homes).toBe(0)
    expect(years[0]!.moneyOut.rent).toBe(12_000)
  })

  test('selling investments can pay for the down payment', () => {
    const { years } = project(plan({}, [home], { taxable: 300_000, taxableBasis: 300_000 }), null)
    expect(years[0]!.balances.homes).toBe(400_000)
    expect(years[0]!.notAffordable).toEqual([])
  })
})

describe('income, saving and taxes', () => {
  test('one plain working year adds up by hand', () => {
    // Salary 80,000, 10% to the 401(k), 4% matched. Taxable 80,000 - 8,000 - 16,600 = 55,400.
    // Tax 5,987 + 22% of 3,375 = 6,729.50. Payroll 6,120. Living 24,000 and rent 12,000. Left 23,150.50.
    const { years } = project(plan({ salary: 80_000, pretaxRate: 0.1, employerMatchRate: 0.04, monthlySpending: 2_000, monthlyRent: 1_000, investLeftover: 0.75 }), null)
    const y = years[0]!
    expect(y.moneyOut.taxes).toBeCloseTo(12_849.5, 2)
    expect(y.balances.pretax).toBeCloseTo(11_200, 2)
    expect(y.balances.taxable).toBeCloseTo(23_150.5 * 0.75, 2)
    expect(y.balances.cash).toBeCloseTo(23_150.5 * 0.25, 2)
  })

  test('the emergency fund fills before leftovers are invested', () => {
    const { years } = project(plan({ salary: 80_000, monthlySpending: 3_000, investLeftover: 1, emergencyMonths: 6 }), null)
    expect(years[0]!.balances.cash).toBeCloseTo(18_000, 2)
    expect(years[0]!.balances.taxable).toBeGreaterThan(1_000)
    expect(years[1]!.balances.cash).toBeCloseTo(18_000, 2)
  })

  test('401(k) contributions stop at the limit', () => {
    const { years } = project(plan({ salary: 300_000, pretaxRate: 0.2 }), null)
    expect(at(years, 30).detail.savedTo.pretax).toBe(25_500)
    expect(at(years, 50).detail.savedTo.pretax).toBe(34_000)
  })

  test('an inheritance raises net worth by its amount in that year', () => {
    const inherit: PlanEvent = { id: 'i', name: 'Inherit', type: 'windfall', age: 50, enabled: true, amount: 150_000, taxable: false, investShare: 1 }
    const base = { salary: 90_000, monthlySpending: 3_000, inflation: 0.02 }
    const without = project(plan(base), null), having = project(plan(base, [inherit]), null)
    expect(at(having.years, 49).netWorth).toBe(at(without.years, 49).netWorth)
    const y = at(having.years, 50)
    expect((y.netWorth - at(without.years, 50).netWorth) * y.toToday).toBeCloseTo(150_000, 2)
    expect(y.detail.savedTo.taxable).toBeCloseTo(150_000 / y.toToday, 2)
  })

  test('investing more comes out of living costs', () => {
    const more: PlanEvent = { id: 'm', name: 'More', type: 'investMore', age: 30, enabled: true, monthly: 500, growth: 0, endAge: null }
    const base = { salary: 80_000, monthlySpending: 2_000 }
    const without = project(plan(base), null).years[0]!, having = project(plan(base, [more]), null).years[0]!
    expect(having.moneyOut.living).toBe(18_000)
    expect(having.balances.taxable).toBeCloseTo(6_000, 2)
    expect(having.balances.cash).toBeCloseTo(without.balances.cash, 2)
  })

  test('marriage changes the tax table and adds income and spending', () => {
    const marry: PlanEvent = { id: 'w', name: 'Marry', type: 'marry', age: 31, enabled: true, partnerSalary: 60_000, partnerGrowth: 0, partnerMonthlySpending: 1_000, partnerSavings: 20_000, partnerRetireAge: 40 }
    const { years } = project(plan({ salary: 80_000, monthlySpending: 2_000 }, [marry]), null)
    // 140,000 - 33,200 = 106,800. 11,974 + 22% of 2,750 = 12,579. Payroll 10,710.
    expect(at(years, 31).moneyOut.taxes).toBeCloseTo(23_289, 2)
    expect(at(years, 31).moneyIn).toMatchObject({ partner: 60_000, windfalls: 20_000 })
    expect(at(years, 31).moneyOut.living).toBe(36_000)
    expect(at(years, 40).moneyIn.partner).toBe(0)
  })

  test('a child costs money until the age given, then college', () => {
    const child: PlanEvent = { id: 'k', name: 'Child', type: 'child', age: 32, enabled: true, monthly: 1_000, untilAge: 18, collegePerYear: 25_000, collegeYears: 4 }
    const { years } = project(plan({ salary: 200_000 }, [child]), null)
    expect([31, 32, 49, 50, 53, 54].map((a) => at(years, a).moneyOut.children)).toEqual([0, 12_000, 12_000, 25_000, 25_000, 0])
  })
})

describe('running short', () => {
  test('cash goes first, then taxable investments, and only gains are taxed', () => {
    const { years } = project(plan({ monthlySpending: 5_000 }, [], { cash: 10_000, taxable: 400_000, taxableBasis: 200_000 }), null)
    const y = years[0]!
    expect(y.balances.cash).toBeCloseTo(0, 2)
    // 50,000 from investments, half of it gain. 25,000 less the 16,600 deduction falls in the 0% rate.
    expect(y.detail.takenFrom.taxable).toBeCloseTo(50_000, 2)
    expect(y.moneyOut.taxes).toBe(0)
  })

  test('a 401(k) withdrawal before 60 pays its own tax and the 10% penalty', () => {
    const { years } = project(plan({ monthlySpending: 3_000 }, [], { pretax: 500_000 }), null)
    const y = years[0]!, taken = y.detail.takenFrom.pretax
    // Tax below the 12% bracket top: 1,280 + 12% of (taken - 16,600 - 12,800).
    expect(taken - (1_280 + 0.12 * (taken - 29_400)) - 0.1 * taken).toBeCloseTo(36_000, 1)
    expect(y.detail.taxes.earlyWithdrawal).toBeCloseTo(taken * 0.1, 2)
    expect(y.shortfall).toBe(0)
  })

  test('from 60 the penalty is gone and the 401(k) goes before Roth', () => {
    const { years } = project(plan({ monthlySpending: 3_000, endAge: 70 }, [], { pretax: 500_000, roth: 100_000 }, 60), null)
    expect(years[0]!.detail.taxes.earlyWithdrawal).toBe(0)
    expect(years[0]!.detail.takenFrom.roth).toBe(0)
  })

  test('required withdrawals start at 75 for someone born in 1960 or later, and at 73 before that', () => {
    const born1967 = project(plan({ endAge: 80 }, [], { pretax: 246_000 }, 60), null).years
    expect(at(born1967, 74).moneyIn.withdrawals).toBe(0)
    expect(at(born1967, 75).moneyIn.withdrawals).toBeCloseTo(246_000 / 24.6, 2)
    const born1957 = project(plan({ endAge: 80 }, [], { pretax: 265_000 }, 70), null).years
    expect(at(born1957, 72).moneyIn.withdrawals).toBe(0)
    expect(at(born1957, 73).moneyIn.withdrawals).toBeCloseTo(10_000, 2)
  })

  test('what no account can pay is a shortfall, never a negative balance', () => {
    const { years, summary } = project(plan({ monthlySpending: 1_000 }, [], { cash: 30_000 }), null)
    expect(years.slice(0, 4).map((y) => y.shortfall)).toEqual([0, 0, 6_000, 12_000])
    expect(summary.runsOutAt).toBe(32)
    expect(years.at(-1)!.netWorth).toBe(0)
  })

  test('loan payments nobody made do not shrink the loan', () => {
    const p = plan({}, [], { cash: 1_000, debts: [{ id: 'd', name: 'Loan', balance: 50_000, rate: 0, monthlyPayment: 500 }] })
    const { years } = project(p, null)
    expect(years[0]!.balances.debts).toBeCloseTo(-49_000, 2)
    expect(years[5]!.balances.debts).toBeCloseTo(-49_000, 2)
    expectBooksToBalance(p)
  })
})

describe('whole plans', () => {
  test('the starter plan is valid and its books balance in every scenario', () => {
    const p = starter()
    expect(planSchema.parse(p)).toEqual(p)
    for (const id of [null, ...p.scenarios.map((s) => s.id)]) expectBooksToBalance(p, id)
  })

  test('books balance for 400 random plans', () => {
    let state = 7
    const random = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647
    const between = (low: number, high: number) => low + random() * (high - low)
    const whole = (low: number, high: number) => Math.round(between(low, high))
    const maybe = (low: number, high: number) => (random() < 0.5 ? null : whole(low, high))
    for (let n = 0; n < 400; n++) {
      const age = () => whole(25, 90), common = (i: number) => ({ id: `e${i}`, name: 'Event', age: age(), enabled: random() < 0.85 })
      const events: PlanEvent[] = [
        { ...common(0), type: 'buyHome', price: between(1e5, 9e5), downPayment: between(0, 0.5), closingCosts: 0.03, mortgageRate: random() < 0.1 ? 0 : between(0.02, 0.09), termYears: whole(10, 30), extraMonthly: between(0, 900), propertyTax: 0.012, upkeep: 0.01, appreciation: between(-0.02, 0.05), replacesRent: random() < 0.7, sellAge: maybe(40, 90) },
        { ...common(1), type: 'payOffDebt', targetId: random() < 0.5 ? 'e0' : 'd' },
        { ...common(2), type: 'newSalary', salary: between(0, 4e5), growth: 0.03 },
        { ...common(3), type: 'extraIncome', perYear: between(0, 5e4), growth: 0.02, endAge: maybe(30, 90), taxable: random() < 0.5 },
        { ...common(4), type: 'breakFromWork', years: whole(1, 5) },
        { ...common(5), type: 'windfall', amount: between(0, 5e5), taxable: random() < 0.5, investShare: random() },
        { ...common(6), type: 'investMore', monthly: between(0, 2_000), growth: 0.02, endAge: maybe(30, 90) },
        { ...common(7), type: 'spendingChange', monthly: between(-3_000, 3_000), growth: 0.02, endAge: maybe(30, 90) },
        { ...common(8), type: 'oneTimeCost', amount: between(0, 2e5) },
        { ...common(9), type: 'child', monthly: between(0, 2_000), untilAge: 18, collegePerYear: 25_000, collegeYears: 4 },
        { ...common(10), type: 'marry', partnerSalary: between(0, 2e5), partnerGrowth: 0.03, partnerMonthlySpending: 1_500, partnerSavings: 2e4, partnerRetireAge: whole(50, 70) },
        { ...common(11), type: 'marketCrash', drop: between(0, 0.6), recoveryYears: whole(0, 6) },
        { ...common(12), type: 'socialSecurity', perYear: between(0, 4e4) }
      ]
      const p = plan({
        retirementAge: whole(30, 75), endAge: 95, inflation: 0.025, salary: between(0, 3e5), salaryGrowth: 0.03, monthlySpending: between(500, 9_000), spendingGrowth: 0.025, monthlyRent: between(0, 3_000),
        rentGrowth: 0.03, retirementSpendingShare: 0.85, investmentReturn: between(-0.02, 0.1), cashReturn: 0.02, pretaxRate: between(0, 0.3), employerMatchRate: 0.04, rothPerYear: between(0, 7_000), investLeftover: random(), emergencyMonths: 6, stateTaxRate: 0.05
      }, events, { cash: between(0, 5e4), taxable: between(0, 2e5), taxableBasis: between(0, 2.5e5), pretax: between(0, 2e5), roth: between(0, 5e4), otherAssets: between(0, 5e4), debts: [{ id: 'd', name: 'Loan', balance: between(0, 8e4), rate: between(0, 0.25), monthlyPayment: between(0, 900) }] }, 25)
      expect(events.every((e) => planEventSchema.safeParse(e).success) && assumptionsSchema.safeParse(p.assumptions).success).toBe(true)
      expectBooksToBalance(p)
    }
  })

  test('scenario changes leave the plan alone, and adopting one merges it', () => {
    const p = starter(), before = project(p, null)
    p.scenarios.push({ id: 's', name: 'Retire at 60', shown: true, changes: { retirementAge: 60 }, events: { 'what-if:inheritance': true } })
    const copy = structuredClone(p)
    const changed = project(p, 's')
    expect(p).toEqual(copy)
    expect(project(p, null)).toEqual(before)
    expect(changed.summary.netWorthAtEnd).not.toBe(before.summary.netWorthAtEnd)
    const adopted = adoptScenario(p, 's')
    expect(adopted.scenarios.map((s) => s.id)).not.toContain('s')
    expect(project(adopted, null).summary).toEqual(changed.summary)
  })

  test('deleting a what-if takes the events made for it, unless another one uses them', () => {
    const p = starter()
    p.scenarios.push({ id: 's', name: 'Both', shown: true, changes: {}, events: { 'what-if:inheritance': true } })
    const ids = (q: Plan) => q.events.map((e) => e.id)
    expect(ids(deleteScenario(p, 'what-if-inherit'))).toEqual(ids(p))
    expect(ids(deleteScenario(deleteScenario(p, 'what-if-inherit'), 's'))).not.toContain('what-if:inheritance')
    expect(project(deleteScenario(p, 's'), null)).toEqual(project(p, null))
  })

  test('retiring earlier never raises net worth at the end', () => {
    const p = starter()
    const ends = Array.from({ length: 26 }, (_, i) => project({ ...p, assumptions: { ...p.assumptions, retirementAge: 45 + i } }, null).summary.netWorthAtEnd)
    for (let i = 1; i < ends.length; i++) expect(ends[i]!).toBeGreaterThanOrEqual(ends[i - 1]! - 0.01)
    expect(ends.at(-1)!).toBeGreaterThan(ends[0]!)
  })
})

describe('range of outcomes', () => {
  test('is the same for the same seed and brackets its middle', () => {
    const p = starter(), a = outcomeRange(p, null, { runs: 200, seed: 5 })
    expect(outcomeRange(p, null, { runs: 200, seed: 5 })).toEqual(a)
    expect(outcomeRange(p, null, { runs: 200, seed: 6 })).not.toEqual(a)
    for (const y of a.years) { expect(y.p10).toBeLessThanOrEqual(y.p50); expect(y.p50).toBeLessThanOrEqual(y.p90) }
  })

  test('has the plan as its middle when nothing is added or taken out', () => {
    const p = plan({ investmentReturn: 0.07 }, [], { roth: 100_000 })
    const middle = outcomeRange(p, null, { runs: 4_000, seed: 1 }).years.at(-1)!.p50
    expect(Math.abs(middle / project(p, null).summary.netWorthAtEnd - 1)).toBeLessThan(0.05)
  })

  test('collapses to the plan when markets never move', () => {
    const p = plan({ investmentReturn: 0.07, investmentVolatility: 0 }, [], { roth: 100_000 })
    expect(outcomeRange(p, null, { runs: 10, seed: 1 }).years.at(-1)).toMatchObject({ p10: expect.closeTo(100_000 * 1.07 ** 31, 2), p90: expect.closeTo(100_000 * 1.07 ** 31, 2) })
  })

  test('success is the share of runs that never ran short', () => {
    expect(outcomeRange(plan({ monthlySpending: 100 }, [], { cash: 900_000 }), null, { runs: 50, seed: 1 }).successRate).toBe(1)
    expect(outcomeRange(plan({ monthlySpending: 9_000 }, [], { cash: 1_000 }), null, { runs: 50, seed: 1 }).successRate).toBe(0)
    const tight = outcomeRange(plan({ monthlySpending: 3_300, inflation: 0 }, [], { roth: 600_000 }), null, { runs: 400, seed: 1 }).successRate
    expect(tight).toBeGreaterThan(0.02)
    expect(tight).toBeLessThan(0.98)
  })
})

describe('simulated futures', () => {
  const none = { markets: false, homes: false, pay: false, costs: false, jobLoss: false }
  const owner = () => plan({ salary: 90_000, salaryGrowth: 0.03, monthlySpending: 2_500, monthlyRent: 1_500, inflation: 0.025, pretaxRate: 0.06, employerMatchRate: 0.04, investmentReturn: 0.06, investLeftover: 0.8 }, [{ ...home, age: 33, appreciation: 0.03 }], { cash: 150_000 })
  const spreadAtEnd = (vary: typeof none, p = owner()) => { const end = simulate(p, null, { runs: 200, seed: 3, vary }).years.at(-1)!; return end.p90 - end.p10 }

  test('with nothing left to chance every run is the plan', () => {
    const p = owner(), { years } = project(p, null), result = simulate(p, null, { runs: 4, seed: 1, vary: none })
    for (const run of result.samples) run.forEach((v, i) => expect(v).toBeCloseTo(years[i]!.netWorth, 4))
  })

  test('each kind of luck spreads the outcomes on its own', () => {
    for (const key of ['markets', 'homes', 'pay', 'costs', 'jobLoss'] as const) expect(spreadAtEnd({ ...none, [key]: true }), key).toBeGreaterThan(1_000)
    expect(spreadAtEnd({ ...none, homes: true }, { ...owner(), events: [] })).toBe(0)
  })

  test('losing a job only ever hurts', () => {
    const p = owner(), planned = project(p, null).summary.netWorthAtEnd
    const { samples } = simulate(p, null, { runs: 60, seed: 3, vary: { ...none, jobLoss: true } })
    for (const run of samples) expect(run.at(-1)!).toBeLessThanOrEqual(planned + 0.01)
  })

  test('says how often a home is out of reach and when money runs out', () => {
    const all = { markets: true, homes: true, pay: true, costs: true, jobLoss: true }
    const tight = simulate(plan({}, [{ ...home, age: 35 }], { taxable: 80_000, taxableBasis: 80_000 }), null, { runs: 200, seed: 1, vary: all })
    expect(tight.missed[0]).toMatchObject({ id: 'home', name: 'Home' })
    expect(tight.missed[0]!.share).toBeGreaterThan(0.1)
    expect(tight.missed[0]!.share).toBeLessThan(0.9)
    const broke = simulate(plan({ monthlySpending: 1_000 }, [], { cash: 30_000 }), null, { runs: 50, seed: 1, vary: none })
    expect(broke).toMatchObject({ successRate: 0, runsOutAt: 32 })
  })
})

describe('starting from today', () => {
  const now = { ...seed.start, cash: 50_000 }
  test('a plan that follows the accounts starts from what they hold now', () => {
    const p = planFromToday(starter(), now, '2026-12-22')
    expect(project(p, null).startNetWorth).toBe(50_000 + 12_000 + 21_000 + 6_000 + 9_000 - 14_000)
    expect(p).toMatchObject({ startYear: 2027, startAge: starter().startAge })
  })
  test('its first year and age move along with time', () => {
    expect(planFromToday(starter(), now, '2028-08-01')).toMatchObject({ startYear: 2029, startAge: starter().startAge + 2 })
  })
  test('a typed starting point stays as typed', () => {
    const typed = { ...starter(), followsAccounts: false }
    expect(planFromToday(typed, now, '2028-08-01')).toBe(typed)
  })
  test('plans saved before this existed follow the accounts', () => {
    const { followsAccounts: _, ...old } = starter()
    expect(planSchema.parse(old).followsAccounts).toBe(true)
  })
})

describe('paychecks', () => {
  test('take-home pay is salary less the 401(k) and the tax on that salary alone', () => {
    const work = { salary: 95_000, pretaxRate: 0.06, monthlySpending: 2_000 }
    const only = project(plan(work), null).years[0]!
    expect(only.detail.paycheck).toMatchObject({ gross: 95_000, pretax: 5_700, tax: expect.closeTo(only.moneyOut.taxes, 2) })
    expect(only.detail.paycheck.takeHome).toBeCloseTo(95_000 - 5_700 - only.moneyOut.taxes, 2)
    const windfall: PlanEvent = { id: 'w', type: 'windfall', name: 'Bonus', age: 30, enabled: true, amount: 200_000, taxable: true, investShare: 1 }
    const withWindfall = project(plan(work, [windfall]), null).years[0]!
    expect(withWindfall.moneyOut.taxes).toBeGreaterThan(only.moneyOut.taxes + 20_000)
    expect(withWindfall.detail.paycheck.takeHome).toBeCloseTo(only.detail.paycheck.takeHome, 2)
  })
  test('there is no paycheck in retirement', () => {
    const years = project(plan({ salary: 95_000, retirementAge: 60, monthlySpending: 1_000 }), null).years
    expect(years.find((y) => y.age === 59)!.detail.paycheck.takeHome).toBeGreaterThan(0)
    expect(years.find((y) => y.age === 60)!.detail.paycheck).toEqual({ gross: 0, pretax: 0, tax: 0, takeHome: 0 })
  })
})

describe('new savings', () => {
  const total = (o: Record<string, number>) => Object.values(o).reduce((t, v) => t + v, 0)
  test('money the law moves out of a 401(k) is not counted as investing or as spending savings', () => {
    const y = project(plan({ monthlySpending: 500, retirementAge: 40, investLeftover: 1 }, [], { pretax: 2_000_000 }, 76), null).years[0]!
    expect(y.detail.savedTo.taxable).toBeGreaterThan(10_000)
    const { invested, taken, cash } = newSavings(y)
    expect(total(invested) + cash).toBeCloseTo(0, 6)
    // What is really used is what pays for living and taxes.
    expect(total(taken)).toBeCloseTo(6_000 + y.moneyOut.taxes, 2)
  })
  test('while working it is everything saved', () => {
    const y = project(plan({ salary: 95_000, pretaxRate: 0.06, employerMatchRate: 0.04, monthlySpending: 2_000, investLeftover: 1 }), null).years[0]!
    expect(total(newSavings(y).invested) + newSavings(y).cash).toBeCloseTo(y.moneyOut.saved, 2)
    expect(total(newSavings(y).taken)).toBe(0)
  })
})
