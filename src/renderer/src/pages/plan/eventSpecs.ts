import { Baby, BadgeCheck, Briefcase, Coins, Gift, Heart, House, Landmark, Receipt, ShoppingBag, Sprout, TreePalm, TrendingDown, type LucideIcon } from 'lucide-react'
import type { Plan, PlanEvent, PlanEventType, Scenario } from '@shared/plan'
import { WHAT_IF_EVENT } from '@shared/project'
import { percent, shortDollars } from '../../format'

export type EventOf<T extends PlanEventType> = Extract<PlanEvent, { type: T }>
type OwnKey<T extends PlanEventType> = Exclude<keyof EventOf<T>, 'id' | 'type' | 'name' | 'enabled' | 'age'> & string
/** `untilAge` is an age that may be left out. `payable` picks a mortgage or a debt. */
export type FieldUnit = 'dollars' | 'percent' | 'plain' | 'untilAge' | 'yesNo' | 'payable'
export interface EventField<K extends string = string> { key: K; label: string; unit: FieldUnit; hint?: string; none?: string }

interface EventSpec<T extends PlanEventType> {
  label: string
  icon: LucideIcon
  ageLabel?: string
  about?: string
  fields: EventField<OwnKey<T>>[]
  create: (plan: Plan, age: number) => Omit<EventOf<T>, 'id' | 'type' | 'name' | 'enabled' | 'age'> & { name?: string; age?: number }
  describe: (event: EventOf<T>) => string
}

const monthly = (value: number) => `${shortDollars(value)} a month`
const growth = { key: 'growth', label: 'Rises each year', unit: 'percent' } as const
const clampAge = (plan: Plan, age: number) => Math.min(plan.assumptions.endAge, Math.max(plan.startAge, age))
/** The payable things in a plan: starting debts, and homes bought in it. */
export const payables = (plan: Plan) => [
  ...plan.events.flatMap((e) => e.type === 'buyHome' ? [{ id: e.id, name: `Mortgage on ${e.name}`, age: e.age + 10 }] : []),
  ...plan.start.debts.map((d) => ({ id: d.id, name: d.name, age: plan.startAge }))
]

export const eventSpecs: { [T in PlanEventType]: EventSpec<T> } = {
  buyHome: {
    label: 'Buy a home', icon: House,
    fields: [
      { key: 'price', label: 'Price', unit: 'dollars' }, { key: 'downPayment', label: 'Down payment', unit: 'percent' },
      { key: 'mortgageRate', label: 'Mortgage interest rate', unit: 'percent' }, { key: 'termYears', label: 'Mortgage length in years', unit: 'plain' },
      { key: 'extraMonthly', label: 'Extra paid each month', unit: 'dollars' }, { key: 'closingCosts', label: 'Closing costs', unit: 'percent', hint: 'Share of the price' },
      { key: 'propertyTax', label: 'Property tax a year', unit: 'percent', hint: 'Share of the value' }, { key: 'upkeep', label: 'Upkeep and insurance a year', unit: 'percent', hint: 'Share of the value' },
      { key: 'appreciation', label: 'Home value rises', unit: 'percent' }, { key: 'sellAge', label: 'Sell it at age', unit: 'untilAge', none: 'Never' },
      { key: 'replacesRent', label: 'Rent stops while you own it', unit: 'yesNo' }
    ],
    create: (plan) => ({ price: Math.max(150_000, Math.round((plan.assumptions.salary * 4) / 10_000) * 10_000), downPayment: 0.1, closingCosts: 0.03, mortgageRate: 0.063, termYears: 30, extraMonthly: 0, propertyTax: 0.011, upkeep: 0.01, appreciation: 0.03, replacesRent: true, sellAge: null }),
    describe: (e) => `${shortDollars(e.price)}, ${percent(e.downPayment, 0)} down`
  },
  payOffDebt: {
    label: 'Pay off a debt', icon: BadgeCheck, about: 'Clears what is left in one payment, from cash and taxable investments.',
    fields: [{ key: 'targetId', label: 'Debt', unit: 'payable' }],
    create: (plan, age) => { const [first] = payables(plan); return { targetId: first?.id ?? 'none', ...(first && { name: `Pay off ${first.name.replace(/^Mortgage on .*/, 'the mortgage')}`, age: clampAge(plan, Math.max(age, first.age)) }) } },
    describe: () => 'In one payment'
  },
  newSalary: {
    label: 'New salary', icon: Briefcase, fields: [{ key: 'salary', label: 'Salary a year', unit: 'dollars' }, growth],
    create: (plan) => ({ salary: Math.round((plan.assumptions.salary * 1.2) / 1000) * 1000, growth: plan.assumptions.salaryGrowth }), describe: (e) => `${shortDollars(e.salary)} a year`
  },
  extraIncome: {
    label: 'Side income', icon: Coins, fields: [{ key: 'perYear', label: 'Amount a year', unit: 'dollars' }, growth, { key: 'endAge', label: 'Until age', unit: 'untilAge', none: 'For life' }, { key: 'taxable', label: 'Taxed as income', unit: 'yesNo' }],
    create: (_plan, age) => ({ perYear: 12_000, growth: 0.025, endAge: age + 10, taxable: true }), describe: (e) => `${shortDollars(e.perYear)} a year`
  },
  breakFromWork: {
    label: 'Break from work', icon: TreePalm, fields: [{ key: 'years', label: 'Years without a salary', unit: 'plain' }],
    create: () => ({ years: 1 }), describe: (e) => `${e.years} ${e.years === 1 ? 'year' : 'years'}`
  },
  windfall: {
    label: 'Inheritance or windfall', icon: Gift, fields: [{ key: 'amount', label: 'Amount', unit: 'dollars' }, { key: 'investShare', label: 'Share invested', unit: 'percent', hint: 'The rest stays as cash' }, { key: 'taxable', label: 'Taxed as income', unit: 'yesNo', hint: 'An inheritance usually is not' }],
    create: () => ({ name: 'Inheritance', amount: 150_000, taxable: false, investShare: 1 }), describe: (e) => shortDollars(e.amount)
  },
  investMore: {
    label: 'Invest more', icon: Sprout, about: 'Comes out of living costs, so you spend this much less.',
    fields: [{ key: 'monthly', label: 'Amount a month', unit: 'dollars' }, growth, { key: 'endAge', label: 'Until age', unit: 'untilAge', none: 'Until you retire' }],
    create: () => ({ monthly: 500, growth: 0.025, endAge: null }), describe: (e) => monthly(e.monthly)
  },
  spendingChange: {
    label: 'Spending goes up or down', icon: ShoppingBag, about: 'Type a minus for spending less.',
    fields: [{ key: 'monthly', label: 'Change a month', unit: 'dollars' }, growth, { key: 'endAge', label: 'Until age', unit: 'untilAge', none: 'For life' }],
    create: () => ({ name: 'Spend more', monthly: 300, growth: 0.025, endAge: null }), describe: (e) => monthly(e.monthly)
  },
  oneTimeCost: {
    label: 'One-time cost', icon: Receipt, fields: [{ key: 'amount', label: 'Amount', unit: 'dollars' }],
    create: () => ({ name: 'Car', amount: 30_000 }), describe: (e) => shortDollars(e.amount)
  },
  child: {
    label: 'Have a child', icon: Baby, ageLabel: 'Your age when the child is born',
    fields: [{ key: 'monthly', label: 'Cost a month', unit: 'dollars' }, { key: 'untilAge', label: 'Until the child is', unit: 'plain' }, { key: 'collegePerYear', label: 'College a year', unit: 'dollars' }, { key: 'collegeYears', label: 'Years of college', unit: 'plain', hint: 'From age 18' }],
    create: () => ({ name: 'Child', monthly: 1_200, untilAge: 18, collegePerYear: 25_000, collegeYears: 4 }), describe: (e) => monthly(e.monthly)
  },
  marry: {
    label: 'Marry', icon: Heart, about: 'Taxes switch to married, filing together.',
    fields: [{ key: 'partnerSalary', label: 'Partner salary', unit: 'dollars' }, { key: 'partnerGrowth', label: 'Partner raise each year', unit: 'percent' }, { key: 'partnerMonthlySpending', label: 'Added living costs a month', unit: 'dollars' }, { key: 'partnerSavings', label: 'Partner savings', unit: 'dollars' }, { key: 'partnerRetireAge', label: 'Your age when they retire', unit: 'plain' }],
    create: (plan) => ({ partnerSalary: 60_000, partnerGrowth: 0.03, partnerMonthlySpending: 1_200, partnerSavings: 15_000, partnerRetireAge: plan.assumptions.retirementAge }), describe: (e) => `Partner earns ${shortDollars(e.partnerSalary)}`
  },
  marketCrash: {
    label: 'Market crash', icon: TrendingDown, fields: [{ key: 'drop', label: 'Investments fall by', unit: 'percent' }, { key: 'recoveryYears', label: 'Years until prices are back', unit: 'plain', hint: '0 means they stay down and grow from there' }],
    create: () => ({ drop: 0.35, recoveryYears: 4 }), describe: (e) => `${percent(e.drop, 0)} drop`
  },
  socialSecurity: {
    label: 'Social Security', icon: Landmark, about: 'Your own estimate is on ssa.gov.', fields: [{ key: 'perYear', label: 'Benefit a year', unit: 'dollars' }],
    create: (plan) => ({ perYear: Math.min(48_000, Math.round(plan.assumptions.salary * 0.35)), age: clampAge(plan, 67) }), describe: (e) => `${shortDollars(e.perYear)} a year`
  }
}
export const eventTypes = Object.keys(eventSpecs) as PlanEventType[]

/** The table is typed per event type; here the type is only known at run time. */
export const specOf = (type: PlanEventType) => eventSpecs[type] as unknown as EventSpec<PlanEventType> & { fields: EventField[] }
export const describeEvent = (event: PlanEvent) => (specOf(event.type).describe as (e: PlanEvent) => string)(event)

export function createEvent(plan: Plan, type: PlanEventType, options: { enabled: boolean; age?: number; with?: Partial<PlanEvent> }): PlanEvent {
  const spec = specOf(type)
  let free = Math.min(plan.startAge + 5, Math.max(plan.startAge, plan.assumptions.retirementAge - 1))
  while (plan.events.some((e) => e.enabled && e.age === free)) free++
  const age = clampAge(plan, options.age ?? free)
  return { id: (options.enabled ? '' : WHAT_IF_EVENT) + crypto.randomUUID(), type, name: spec.label, age, enabled: options.enabled, ...spec.create(plan, age), ...options.with } as PlanEvent
}

const rateText = (rate: number) => percent(rate, 2).replace(/\.?0+%$/, '%')

/** A name that states the one thing a what-if does, or null when it does more than that. */
function plainName(events: PlanEvent[], { changes, events: switched }: Pick<Scenario, 'changes' | 'events'>): string | null {
  const [change, ...moreChanges] = Object.entries(changes), [event, ...moreEvents] = Object.entries(switched)
  if (moreChanges.length || moreEvents.length || (change && event)) return null
  if (change) {
    const [key, value] = change
    if (typeof value !== 'number') return null
    switch (key) {
      case 'retirementAge': return `Retire at ${value}`
      case 'investmentReturn': return `Investments grow ${rateText(value)}`
      case 'rentGrowth': return `Rent rises ${rateText(value)} a year`
      case 'monthlySpending': return `Live on ${shortDollars(value)} a month`
      default: return null
    }
  }
  const e = event?.[1] ? events.find((o) => o.id === event[0]) : undefined
  switch (e?.type) {
    case 'investMore': return `Invest ${shortDollars(e.monthly)} more a month`
    case 'buyHome': return `Buy a home at ${e.age}`
    case 'windfall': return `Inherit ${shortDollars(e.amount)} at ${e.age}`
    case 'marketCrash': return `Market crash at ${e.age}`
    case 'child': return `Have a child at ${e.age}`
    case 'payOffDebt': return `Pay off early, at ${e.age}`
    default: return null
  }
}

/** Keeps a plain name true when its number changes. A name the owner typed is left alone. */
export function keepNamesTrue(before: Plan, after: Plan): Plan {
  let changed = false
  const scenarios = after.scenarios.map((s) => {
    const old = before.scenarios.find((o) => o.id === s.id)
    if (!old || old.name !== s.name || old.name !== plainName(before.events, old)) return s
    const name = plainName(after.events, s)
    if (name === null || name === s.name) return s
    changed = true
    return { ...s, name }
  })
  return changed ? { ...after, scenarios } : after
}

type Built = Pick<Scenario, 'changes'> & { events: PlanEvent[] }
interface WhatIfTemplate { name: string; icon: LucideIcon; build: (plan: Plan) => Partial<Built> | string }

/** A string back from `build` says why the what-if does not apply to this plan. */
export const whatIfs: WhatIfTemplate[] = [
  { name: 'Invest more', icon: Sprout, build: (p) => ({ events: [createEvent(p, 'investMore', { enabled: false, age: p.startAge })] }) },
  { name: 'Retire earlier', icon: TreePalm, build: (p) => ({ changes: { retirementAge: Math.max(p.startAge, p.assumptions.retirementAge - 5) } }) },
  { name: 'Buy a home', icon: House, build: (p) => ({ events: [createEvent(p, 'buyHome', { enabled: false })] }) },
  { name: 'Inheritance', icon: Gift, build: (p) => ({ events: [createEvent(p, 'windfall', { enabled: false, age: Math.max(50, p.startAge + 5) })] }) },
  { name: 'Rent rises faster', icon: ShoppingBag, build: (p) => p.assumptions.monthlyRent > 0 ? { changes: { rentGrowth: round(p.assumptions.rentGrowth + 0.02) } } : 'This plan has no rent.' },
  { name: 'Lower returns', icon: TrendingDown, build: (p) => ({ changes: { investmentReturn: round(p.assumptions.investmentReturn - 0.02) } }) },
  { name: 'Market crash', icon: TrendingDown, build: (p) => ({ events: [createEvent(p, 'marketCrash', { enabled: false, age: Math.max(p.startAge, p.assumptions.retirementAge - 1) })] }) },
  { name: 'Have a child', icon: Baby, build: (p) => ({ events: [createEvent(p, 'child', { enabled: false })] }) },
  { name: 'Spend 10% less', icon: Coins, build: (p) => ({ changes: { monthlySpending: Math.round((p.assumptions.monthlySpending * 0.9) / 10) * 10 } }) },
  {
    name: 'Pay off the mortgage early', icon: BadgeCheck, build: (p) => {
      const home = p.events.find((e) => e.type === 'buyHome' && e.enabled)
      if (!home) return 'Add a home to the plan first.'
      return { events: [createEvent(p, 'payOffDebt', { enabled: false, with: { targetId: home.id, name: 'Pay off the mortgage', age: clampAge(p, home.age + 12) } })] }
    }
  }
]

export function buildScenario({ changes = {}, events = [] }: Partial<Built>, fallbackName: string): { scenario: Scenario; events: PlanEvent[] } {
  const own = { changes, events: Object.fromEntries(events.map((e) => [e.id, true])) }
  return { scenario: { id: crypto.randomUUID(), name: plainName(events, own) ?? fallbackName, shown: true, ...own }, events }
}

function round(rate: number) { return Math.round(rate * 10_000) / 10_000 }

/** What-if number `i` keeps this color on the chart and in the list. Marigold is taken by events. */
const colors = ['var(--c1)', 'var(--c4)', 'var(--c3)', 'var(--c5)', 'var(--c6)'] as const
export const scenarioColor = (index: number) => colors[index] ?? 'var(--c-other)'
