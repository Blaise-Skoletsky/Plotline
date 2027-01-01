import type { Holding, IsoDate } from '@shared/types'
import { planSchema, type Plan, type PlanEvent, type PlanSeed } from '@shared/plan'
import { firstPlanYear, newPlan } from '@shared/project'
import { applyBankBatch, type BankAccount, type BankBatch, type BankInvestments, type BankLiability, type BankTransaction } from './bank'
import { addDays, addMonths, dateIn, dayOfMonth, daysBetween, monthOf, periodStart, shiftPeriod, toDays, weekday } from './dates'
import type { Database } from './db'
import { reclassify } from './classify'
import { splitTransaction } from './transactions'
import { refreshRecurring } from './recurring'

/**
 * A made-up owner: a renter in their late twenties with one job, two cards, two loans and some investing.
 *
 * Every random choice is seeded by its date and purpose, so a day always produces the same events. Opening the demo on a
 * later date replays the same history and adds the new days, which reach the database the way a bank sync does.
 */
export interface DemoSpan {
  /** First day of the history. */
  start: IsoDate
  /** The day the demo was created. One-off events are placed relative to it. */
  anchor: IsoDate
  today: IsoDate
}

type Random = () => number
function seeded(key: string): Random {
  let state = 2166136261
  for (let i = 0; i < key.length; i++) state = Math.imul(state ^ key.charCodeAt(i), 16777619)
  return () => {
    state = (state + 0x6D2B79F5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const normal = (random: Random): number => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
const pick = <T>(random: Random, items: readonly T[]): T => items[Math.floor(random() * items.length)]!
const between = (random: Random, low: number, high: number): number => Math.round((low + (high - low) * random()) * 100)

const CHECKING = 'demo-checking'
const SAVINGS = 'demo-savings'
const TRAVEL_CARD = 'demo-travel-card'
const EVERYDAY_CARD = 'demo-everyday-card'
const RETIREMENT = 'demo-401k'
const ROTH = 'demo-roth'
const BROKERAGE = 'demo-brokerage'
const STUDENT_LOAN = 'demo-student-loan'
const AUTO_LOAN = 'demo-auto-loan'
const CAR = 'demo-car'

interface Place { name: string; low: number; high: number; detailed: string; text?: string }
const place = (detailed: string, rows: [name: string, low: number, high: number, text?: string][]): Place[] =>
  rows.map(([name, low, high, text]) => ({ name, low, high, detailed, text }))

const GROCERS = place('FOOD_AND_DRINK_GROCERIES', [
  ["Trader Joe's", 24, 72, 'TRADER JOE S #182'], ["Trader Joe's", 18, 58, 'TRADER JOE S #182'], ['Safeway', 12, 64, 'SAFEWAY #1547'], ['Whole Foods', 22, 78, 'WHOLEFDS MKT 10234'], ['Costco', 78, 168, 'COSTCO WHSE #0482']
])
const RESTAURANTS = place('FOOD_AND_DRINK_RESTAURANT', [
  ['Chipotle', 11, 19, 'CHIPOTLE 2210'], ['Sweetgreen', 13, 20], ['Thai Basil', 18, 46, 'SQ *THAI BASIL'], ['Golden Lotus', 22, 58, 'TST* GOLDEN LOTUS'], ["Tony's Pizza", 16, 38, 'TST* TONYS PIZZA'],
  ['Shake Shack', 13, 24], ['El Farolito', 10, 22, 'SQ *EL FAROLITO'], ['Ramen Nagi', 20, 44], ['The Alembic', 26, 72, 'TST* THE ALEMBIC'], ['DoorDash', 22, 48, 'DD *DOORDASH'], ['DoorDash', 20, 44, 'DD *DOORDASH'], ['Little Star', 24, 62, 'SQ *LITTLE STAR']
])
const COFFEE = place('FOOD_AND_DRINK_COFFEE', [['Blue Bottle Coffee', 4.5, 11, 'BLUE BOTTLE COFFEE'], ['Starbucks', 4, 10, 'STARBUCKS STORE 05521'], ['Ritual Coffee', 4.5, 12, 'SQ *RITUAL COFFEE']])
const GAS = place('TRANSPORTATION_GAS', [['Shell', 34, 54, 'SHELL OIL 57442'], ['Chevron', 36, 56, 'CHEVRON 0094821']])
const RIDES = place('TRANSPORTATION_TAXIS_AND_RIDE_SHARES', [['Uber', 9, 32, 'UBER *TRIP'], ['Lyft', 9, 28, 'LYFT *RIDE']])
const PARKING = place('TRANSPORTATION_PARKING', [['ParkMobile', 3, 14, 'PARKMOBILE 4021'], ['FasTrak', 7, 9, 'FASTRAK CSC']])
const SHOPS = [
  ...place('GENERAL_MERCHANDISE_ONLINE_MARKETPLACES', [['Amazon', 9, 74, 'AMZN Mktp US*2K4'], ['Amazon', 12, 96, 'AMZN Mktp US*7H1'], ['Etsy', 14, 58]]),
  ...place('GENERAL_MERCHANDISE_SUPERSTORES', [['Target', 16, 92, 'TARGET 00014423']]),
  ...place('GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES', [['Uniqlo', 24, 96], ['Nordstrom Rack', 32, 128], ['REI', 28, 156, 'REI #88']]),
  ...place('HOME_IMPROVEMENT_FURNITURE', [['IKEA', 28, 145]]),
  ...place('GENERAL_MERCHANDISE_ELECTRONICS', [['Best Buy', 24, 190, 'BEST BUY 00001123']])
]
const FUN = place('ENTERTAINMENT_OTHER_ENTERTAINMENT', [['AMC Theatres', 15, 34, 'AMC 0422'], ['Ticketmaster', 48, 164, 'TICKETMASTER'], ['Steam', 9, 39, 'STEAMGAMES.COM'], ['Bowl Haus', 22, 48]])
const HEALTH = [...place('MEDICAL_PHARMACIES_AND_SUPPLEMENTS', [['Walgreens', 8, 32, 'WALGREENS #4422'], ['CVS', 7, 36, 'CVS/PHARMACY #0921']]), ...place('MEDICAL_PRIMARY_CARE', [['One Medical', 30, 60]])]

interface Bill { name: string; text: string; account: string; day: number; detailed: string; amount: (date: IsoDate, month: number) => number; from?: IsoDate; until?: IsoDate; everyMonths?: number }

interface Asset { id: string; ticker: string | null; name: string; assetClass: Holding['assetClass']; price: number; growth: number; noise: number; beta: number; yield: number }
const ASSETS: Asset[] = [
  { id: 'demo-fxaix', ticker: 'FXAIX', name: 'Fidelity 500 Index Fund', assetClass: 'mutual fund', price: 204, growth: 0.12, noise: 0.002, beta: 1, yield: 0 },
  { id: 'demo-fxnax', ticker: 'FXNAX', name: 'Fidelity U.S. Bond Index Fund', assetClass: 'bond', price: 10.32, growth: 0.02, noise: 0.0015, beta: 0.05, yield: 0 },
  { id: 'demo-vti', ticker: 'VTI', name: 'Vanguard Total Stock Market ETF', assetClass: 'etf', price: 291, growth: 0.115, noise: 0.002, beta: 1, yield: 0.013 },
  { id: 'demo-vxus', ticker: 'VXUS', name: 'Vanguard Total International Stock ETF', assetClass: 'etf', price: 59.8, growth: 0.1, noise: 0.004, beta: 0.8, yield: 0.028 },
  { id: 'demo-aapl', ticker: 'AAPL', name: 'Apple Inc.', assetClass: 'stock', price: 238, growth: 0.07, noise: 0.011, beta: 1.1, yield: 0.004 },
  { id: 'demo-msft', ticker: 'MSFT', name: 'Microsoft Corporation', assetClass: 'stock', price: 428, growth: 0.1, noise: 0.009, beta: 1, yield: 0.008 },
  { id: 'demo-nvda', ticker: 'NVDA', name: 'NVIDIA Corporation', assetClass: 'stock', price: 138, growth: 0.24, noise: 0.018, beta: 1.8, yield: 0 },
  { id: 'demo-cost', ticker: 'COST', name: 'Costco Wholesale Corporation', assetClass: 'stock', price: 952, growth: -0.03, noise: 0.008, beta: 0.7, yield: 0.005 },
  { id: 'demo-dis', ticker: 'DIS', name: 'The Walt Disney Company', assetClass: 'stock', price: 114, growth: -0.09, noise: 0.01, beta: 1, yield: 0 },
  { id: 'demo-pfe', ticker: 'PFE', name: 'Pfizer Inc.', assetClass: 'stock', price: 26.1, growth: -0.06, noise: 0.008, beta: 0.4, yield: 0.06 },
  { id: 'demo-schd', ticker: 'SCHD', name: 'Schwab U.S. Dividend Equity ETF', assetClass: 'etf', price: 27.9, growth: 0.04, noise: 0.004, beta: 0.7, yield: 0.036 },
  { id: 'demo-btc', ticker: 'BTC', name: 'Bitcoin', assetClass: 'crypto', price: 95800, growth: 0.06, noise: 0.024, beta: 1.6, yield: 0 }
]
const CASH_ID = 'demo-usd'

type Move = BankInvestments['activity'][number]
interface Lot { quantity: number; cost: number }

class Portfolio {
  cash = 0
  #moves = 0
  readonly lots = new Map<string, Lot[]>()
  constructor(readonly accountId: string, readonly activity: Move[], readonly priceOn: (id: string, date: IsoDate) => number) {}

  #record(date: IsoDate, type: Move['type'], asset: Asset | null, quantity: number, amount: number, name: string): void {
    this.activity.push({ id: `${this.accountId}:${this.#moves++}`, accountId: this.accountId, securityId: asset?.id ?? null, date, type, name, quantity, amount })
  }
  /** `cents` is spent on whole and part shares at that day's price. */
  buy(date: IsoDate, asset: Asset, cents: number, price = this.priceOn(asset.id, date)): void {
    const quantity = Math.round(cents / 100 / price * 1e6) / 1e6
    this.lots.set(asset.id, [...this.lots.get(asset.id) ?? [], { quantity, cost: cents }])
    this.cash -= cents
    this.#record(date, 'buy', asset, quantity, -cents, `Buy ${asset.ticker}`)
  }
  sell(date: IsoDate, asset: Asset, part: number): number {
    const lots = this.lots.get(asset.id) ?? []
    const quantity = Math.round(this.shares(asset.id) * part * 1e6) / 1e6
    const proceeds = Math.round(quantity * this.priceOn(asset.id, date) * 100)
    let left = quantity
    while (left > 1e-9 && lots[0]) {
      const lot = lots[0]
      const used = Math.min(left, lot.quantity)
      lot.cost -= Math.round(lot.cost * used / lot.quantity)
      lot.quantity = Math.round((lot.quantity - used) * 1e6) / 1e6
      left -= used
      if (lot.quantity <= 1e-9) lots.shift()
    }
    this.cash += proceeds
    this.#record(date, 'sell', asset, -quantity, proceeds, `Sell ${asset.ticker}`)
    return proceeds
  }
  deposit(date: IsoDate, cents: number): void {
    this.cash += cents
    this.#record(date, 'transfer', null, 0, cents, 'Deposit from checking')
  }
  dividends(date: IsoDate, reinvest: boolean): void {
    for (const asset of ASSETS) {
      const cents = Math.round(this.shares(asset.id) * this.priceOn(asset.id, date) * asset.yield / 4 * 100)
      if (cents < 100) continue
      this.cash += cents
      this.#record(date, 'dividend', asset, 0, cents, `${asset.ticker} dividend`)
      if (reinvest) this.buy(date, asset, cents)
    }
  }
  shares(id: string): number {
    return (this.lots.get(id) ?? []).reduce((total, lot) => total + lot.quantity, 0)
  }
  holdings(today: IsoDate): BankInvestments['holdings'] {
    const rows = ASSETS.filter((a) => this.shares(a.id) > 0).map((a) => {
      const price = this.priceOn(a.id, today)
      const quantity = Math.round(this.shares(a.id) * 1e6) / 1e6
      return { accountId: this.accountId, securityId: a.id, quantity, price, value: Math.round(quantity * price * 100), costBasis: this.lots.get(a.id)!.reduce((total, lot) => total + lot.cost, 0) as number | null }
    })
    if (this.cash > 0) rows.push({ accountId: this.accountId, securityId: CASH_ID, quantity: this.cash / 100, price: 1, value: this.cash, costBasis: this.cash })
    return rows
  }
}

function pricePaths({ start, today }: DemoSpan): { priceOn: (id: string, date: IsoDate) => number; rows: BankInvestments['prices'] } {
  const days = daysBetween(start, today) + 1
  // Two sell-offs, each a slide of about three weeks and a recovery of a few months.
  const slump = (day: number, begins: number, depth: number): number => {
    const t = day - begins
    return t < 0 ? 0 : t < 22 ? -depth * t / 22 : -depth * Math.exp(-(t - 22) / 45)
  }
  const market: number[] = []
  let drift = 0
  for (let day = 0; day < days; day++) {
    drift = drift * 0.985 + normal(seeded(`market:${addDays(start, day)}`)) * 0.0065
    market.push(drift + slump(day, 95, 0.12) + slump(day, 455, 0.09))
  }
  const paths = new Map<string, Float64Array>()
  const rows: BankInvestments['prices'] = []
  for (const asset of ASSETS) {
    const path = new Float64Array(days)
    let own = 0
    const base = asset.beta * market[0]!
    for (let day = 0; day < days; day++) {
      const date = addDays(start, day)
      const open = asset.assetClass === 'crypto' || (weekday(date) !== 0 && weekday(date) !== 6)
      if (!open && day > 0) { path[day] = path[day - 1]!; continue }
      if (day > 0) own = own * 0.98 + normal(seeded(`${asset.id}:${date}`)) * asset.noise
      path[day] = Math.round(asset.price * Math.exp(Math.log(1 + asset.growth) * day / 365 + asset.beta * market[day]! - base + own) * 100) / 100
      rows.push({ securityId: asset.id, date, price: path[day]! })
    }
    paths.set(asset.id, path)
  }
  return { priceOn: (id, date) => paths.get(id)![Math.max(daysBetween(start, date), 0)]!, rows }
}

interface DemoData {
  connections: { id: string; institution: string; batch: BankBatch }[]
  snapshots: { accountId: string; date: IsoDate; balance: number }[]
  carValue: number
  yearlyInterest: { accountId: string; year: number; amount: number }[]
}

const nextWeekday = (date: IsoDate): IsoDate => weekday(date) === 6 ? addDays(date, 2) : weekday(date) === 0 ? addDays(date, 1) : date

export function generateDemo(span: DemoSpan): DemoData {
  const { start, anchor, today } = span
  const transactions: BankTransaction[] = []
  const posted = new Map<string, number>([[CHECKING, 486_655], [SAVINGS, 920_000], [TRAVEL_CARD, -61_240], [EVERYDAY_CARD, -28_815]])
  const waiting = new Map<string, number>()
  const post = (stream: string, accountId: string, date: IsoDate, amount: number, merchant: string, detailed: string, text = merchant.toUpperCase()): void => {
    const pending = date >= addDays(today, -1) && (accountId === TRAVEL_CARD || accountId === EVERYDAY_CARD)
    const primary = ['FOOD_AND_DRINK', 'LOAN_PAYMENTS', 'TRANSFER_IN', 'TRANSFER_OUT', 'BANK_FEES', 'ENTERTAINMENT', 'GENERAL_MERCHANDISE', 'HOME_IMPROVEMENT', 'MEDICAL', 'PERSONAL_CARE',
      'GENERAL_SERVICES', 'GOVERNMENT_AND_NON_PROFIT', 'TRANSPORTATION', 'TRAVEL', 'RENT_AND_UTILITIES', 'INCOME'].find((p) => detailed.startsWith(p))!
    transactions.push({ id: `demo:${date}:${stream}`, accountId, replaces: null, date, amount, pending, originalName: text, merchant, primary, detailed })
    const ledger = pending ? waiting : posted
    ledger.set(accountId, (ledger.get(accountId) ?? 0) + amount)
  }
  const spend = (stream: string, accountId: string, date: IsoDate, random: Random, places: Place[], scale = 1): void => {
    const p = pick(random, places)
    post(stream, accountId, date, -Math.round(between(random, p.low, p.high) * scale), p.name, p.detailed, p.text)
  }

  const raise = addMonths(start, 13)
  const priceRise = addDays(anchor, -30)
  const { priceOn, rows: prices } = pricePaths(span)
  const activity: Move[] = []
  const retirement = new Portfolio(RETIREMENT, activity, priceOn)
  const roth = new Portfolio(ROTH, activity, priceOn)
  const brokerage = new Portfolio(BROKERAGE, activity, priceOn)
  const asset = (ticker: string): Asset => ASSETS.find((a) => a.ticker === ticker)!
  const opening = (account: Portfolio, ticker: string, cents: number, daysBefore: number, priceShare: number): void => {
    account.buy(nextWeekday(addDays(start, -daysBefore)), asset(ticker), cents, Math.round(asset(ticker).price * priceShare * 100) / 100)
  }
  opening(retirement, 'FXAIX', 1_640_000, 420, 0.82); opening(retirement, 'FXNAX', 620_000, 420, 0.98)
  opening(roth, 'VTI', 690_000, 380, 0.81); opening(roth, 'VXUS', 310_000, 380, 0.94)
  opening(brokerage, 'VTI', 280_000, 340, 0.84); opening(brokerage, 'AAPL', 210_000, 500, 0.79); opening(brokerage, 'MSFT', 190_000, 310, 0.93)
  opening(brokerage, 'NVDA', 120_000, 460, 0.42); opening(brokerage, 'COST', 160_000, 150, 0.95); opening(brokerage, 'DIS', 150_000, 420, 0.92)
  opening(brokerage, 'PFE', 110_000, 280, 1.12); opening(brokerage, 'BTC', 130_000, 240, 0.7)
  retirement.cash = 0
  roth.cash = 0
  brokerage.cash = 21_400

  const loans = [
    { id: STUDENT_LOAN, balance: 2_684_000, rate: 0.0505, payment: 28_500, day: 15, name: 'Nelnet', text: 'NELNET STUDENT LN PMT', detailed: 'LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT' },
    { id: AUTO_LOAN, balance: 1_792_000, rate: 0.0619, payment: 35_240, day: 8, name: 'Capital One Auto Finance', text: 'CAPITAL ONE AUTO PYMT', detailed: 'LOAN_PAYMENTS_CAR_PAYMENT' }
  ]
  const snapshots: DemoData['snapshots'] = loans.map((l) => ({ accountId: l.id, date: start, balance: -l.balance }))
  const interest = new Map<string, number>()
  let carValue = 2_010_000
  snapshots.push({ accountId: CAR, date: start, balance: carValue })

  const statements = [
    { card: TRAVEL_CARD, closes: 22, due: 17, owed: 61_240, name: 'Chase Card', text: 'Payment Thank You - Web' },
    { card: EVERYDAY_CARD, closes: 27, due: 21, owed: 28_815, name: 'American Express', text: 'AUTOPAY PAYMENT - THANK YOU' }
  ]
  const electricity = [118, 109, 92, 74, 62, 71, 96, 104, 86, 66, 81, 112]
  const bills: Bill[] = [
    { name: 'Cedar Park Apartments', text: 'CEDAR PARK APTS RENT WEB PMT', account: CHECKING, day: 1, detailed: 'RENT_AND_UTILITIES_RENT', amount: (date) => date < addMonths(start, 9) ? 1695 : date < addMonths(start, 21) ? 1765 : 1840 },
    { name: 'PG&E', text: 'PGANDE WEB ONLINE', account: CHECKING, day: 12, detailed: 'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY', amount: (date, month) => electricity[month - 1]! * (0.93 + seeded(`power:${monthOf(date)}`)() * 0.14) },
    { name: 'Xfinity', text: 'COMCAST XFINITY', account: EVERYDAY_CARD, day: 19, detailed: 'RENT_AND_UTILITIES_INTERNET_AND_CABLE', amount: () => 65 },
    { name: 'Mint Mobile', text: 'MINT MOBILE', account: EVERYDAY_CARD, day: 6, detailed: 'RENT_AND_UTILITIES_TELEPHONE', amount: () => 30 },
    { name: 'GEICO', text: 'GEICO *AUTO', account: CHECKING, day: 10, detailed: 'GENERAL_SERVICES_INSURANCE', amount: (date) => date < addMonths(start, 12) ? 124.4 : 131.9 },
    { name: 'Lemonade', text: 'LEMONADE INSURANCE', account: EVERYDAY_CARD, day: 4, detailed: 'GENERAL_SERVICES_INSURANCE', amount: () => 14.5 },
    { name: 'Netflix', text: 'NETFLIX.COM', account: TRAVEL_CARD, day: 9, detailed: 'ENTERTAINMENT_TV_AND_MOVIES', amount: (date) => date < priceRise ? 15.49 : 17.99 },
    { name: 'Spotify', text: 'SPOTIFY USA', account: TRAVEL_CARD, day: 14, detailed: 'ENTERTAINMENT_MUSIC_AND_AUDIO', amount: () => 11.99 },
    { name: 'iCloud', text: 'APPLE.COM/BILL', account: TRAVEL_CARD, day: 20, detailed: 'ENTERTAINMENT_OTHER_ENTERTAINMENT', amount: () => 2.99 },
    { name: 'Max', text: 'MAX HELP.MAX.COM', account: TRAVEL_CARD, day: 23, detailed: 'ENTERTAINMENT_TV_AND_MOVIES', amount: () => 16.99, until: addMonths(anchor, -5) },
    { name: 'The New York Times', text: 'NYTIMES DIGITAL', account: TRAVEL_CARD, day: 3, detailed: 'GENERAL_MERCHANDISE_BOOKSTORES_AND_NEWSSTANDS', amount: () => 17, from: addMonths(start, 4) },
    { name: 'Movement Climbing', text: 'MOVEMENT CLIMBING YOGA', account: EVERYDAY_CARD, day: 5, detailed: 'PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS', amount: (date) => date < addMonths(start, 14) ? 82 : 88 },
    { name: 'Doctors Without Borders', text: 'DOCTORS W/O BORDERS', account: TRAVEL_CARD, day: 16, detailed: 'GOVERNMENT_AND_NON_PROFIT_DONATIONS', amount: () => 35 },
    { name: '1-800 Contacts', text: '1800CONTACTS', account: EVERYDAY_CARD, day: 11, detailed: 'MEDICAL_EYE_CARE', amount: () => 86, everyMonths: 3 },
    { name: 'Amazon Prime', text: 'AMAZON PRIME*ANNUAL', account: TRAVEL_CARD, day: 18, detailed: 'GENERAL_SERVICES_OTHER_GENERAL_SERVICES', amount: () => 139, everyMonths: 12 }
  ]
  const trips = [
    { begins: '03-13', nights: 3, flight: 218, stay: 164, where: 'Hotel Congress' },
    { begins: '07-09', nights: 7, flight: 486, stay: 172, where: 'Airbnb' },
    { begins: '10-10', nights: 2, flight: 0, stay: 189, where: 'Airbnb' },
    { begins: '12-23', nights: 5, flight: 372, stay: 0, where: '' }
  ]
  const onTrip = (date: IsoDate): boolean => trips.some((t) => { const d = daysBetween(`${date.slice(0, 4)}-${t.begins}`, date); return d >= 0 && d <= t.nights })
  const diningBySeason = [0.85, 0.95, 1, 1.05, 1.1, 1.2, 1.2, 1.15, 1, 1, 1, 1.2]
  const shoppingBySeason = [0.7, 0.75, 0.9, 1, 1, 1, 0.9, 1.2, 1, 1, 1.5, 2.1]

  const saleOfDisney = nextWeekday(addDays(anchor, -128))
  const saleOfNvidia = nextWeekday(addDays(anchor, -61))
  const secondDisneyBuy = nextWeekday(addDays(anchor, -310))

  for (let date = start; date <= today; date = addDays(date, 1)) {
    const day = dayOfMonth(date)
    const month = Number(date.slice(5, 7))
    const dow = weekday(date)
    const weekend = dow === 0 || dow === 6
    const afterRaise = date >= raise
    const roll = (purpose: string): Random => seeded(`${purpose}:${date}`)

    if (dow === 5 && Math.floor(toDays(date) / 7) % 2 === 0) {
      const gross = afterRaise ? 400_000 : 353_846
      post('pay', CHECKING, date, afterRaise ? 281_437 : 252_118, 'Northwind Labs', 'INCOME_SALARY', 'NORTHWIND LABS DIRECT DEP')
      retirement.buy(date, asset('FXAIX'), Math.round(gross * 0.1 * 0.75))
      retirement.buy(date, asset('FXNAX'), Math.round(gross * 0.1 * 0.25))
    }
    if (month === 3 && day === 20) post('bonus', CHECKING, date, afterRaise ? 338_000 : 264_000, 'Northwind Labs Bonus', 'INCOME_SALARY', 'NORTHWIND LABS BONUS')
    if (month === 4 && day === 3) post('refund', CHECKING, date, between(roll('refund'), 480, 980), 'IRS Treasury', 'INCOME_TAX_REFUND', 'IRS TREAS 310 TAX REF')
    if (month === 2 && day === 24) post('taxes', TRAVEL_CARD, date, -8900, 'TurboTax', 'GENERAL_SERVICES_ACCOUNTING_AND_FINANCIAL_PLANNING', 'INTUIT *TURBOTAX')

    for (const bill of bills) {
      if (date !== dateIn(monthOf(date), bill.day) || (bill.from && date < bill.from) || (bill.until && date >= bill.until)) continue
      if (bill.everyMonths && month % bill.everyMonths !== 2 % bill.everyMonths) continue
      post(`bill-${bill.name}`, bill.account, date, -Math.round(bill.amount(date, month) * 100), bill.name, bill.detailed, bill.text)
    }
    for (const loan of loans) {
      if (day !== loan.day) continue
      const charge = Math.round(loan.balance * loan.rate / 12)
      const key = `${loan.id}|${date.slice(0, 4)}`
      interest.set(key, (interest.get(key) ?? 0) + charge)
      loan.balance -= loan.payment - charge
      post(`loan-${loan.id}`, CHECKING, date, -loan.payment, loan.name, loan.detailed, loan.text)
      snapshots.push({ accountId: loan.id, date, balance: -loan.balance })
    }
    for (const s of statements) {
      if (day === s.due && s.owed > 0) {
        post(`card-out-${s.card}`, CHECKING, date, -s.owed, s.name, 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT', `${s.name.toUpperCase()} AUTOPAY PPD`)
        // The far side of the payment settles at once, so both accounts always agree.
        transactions.push({ id: `demo:${date}:card-in-${s.card}`, accountId: s.card, replaces: null, date, amount: s.owed, pending: false, originalName: s.text, merchant: s.name, primary: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' })
        posted.set(s.card, posted.get(s.card)! + s.owed)
        s.owed = 0
      }
      if (day === s.closes) s.owed = -posted.get(s.card)! - (waiting.get(s.card) ?? 0)
    }
    // Plaid files these as transfers, so there is something to review.
    if (day === 13 && month % 2 === 1) post('check', CHECKING, date, 12_500, 'Mobile deposit', 'TRANSFER_IN_DEPOSIT', 'MOBILE CHECK DEPOSIT')
    if ((day === 20 && month === 9) || (day === 4 && month === 12)) post('app', CHECKING, date, between(roll('app'), 40, 180), 'Sam Rivera', 'TRANSFER_IN_ACCOUNT_TRANSFER', 'ZELLE FROM SAM RIVERA')
    if (day === 2) {
      const amount = afterRaise ? 40_000 : 30_000
      post('save-out', CHECKING, date, -amount, 'Transfer to savings', 'TRANSFER_OUT_SAVINGS', 'ONLINE TRANSFER TO SAV ...7731')
      post('save-in', SAVINGS, date, amount, 'Transfer from checking', 'TRANSFER_IN_SAVINGS', 'ONLINE TRANSFER FROM CHK ...4402')
    }
    if (monthOf(addDays(date, 1)) !== monthOf(date)) {
      post('interest', SAVINGS, date, Math.round(posted.get(SAVINGS)! * 0.038 / 12), 'Interest', 'INCOME_INTEREST_EARNED', 'INTEREST PAYMENT')
      carValue = Math.round(carValue * 0.99 / 10_000) * 10_000
      snapshots.push({ accountId: CAR, date, balance: carValue })
    }

    const investOn = (d: number): boolean => date === nextWeekday(dateIn(monthOf(date), d))
    if (investOn(5)) {
      const amount = 30_000
      post('roth', CHECKING, date, -amount, 'Vanguard', 'TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS', 'VANGUARD BUY INVESTMENT')
      roth.deposit(date, amount)
      roth.buy(date, asset('VTI'), amount * 0.7)
      roth.buy(date, asset('VXUS'), amount * 0.3)
    }
    if (investOn(16)) {
      const amount = afterRaise ? 30_000 : 20_000
      post('brokerage', CHECKING, date, -amount, 'Vanguard', 'TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS', 'VANGUARD BUY INVESTMENT')
      brokerage.deposit(date, amount)
      brokerage.buy(date, asset('VTI'), amount * 0.6)
      brokerage.buy(date, asset('SCHD'), amount * 0.4)
    }
    if (month % 3 === 0 && date === nextWeekday(dateIn(monthOf(date), 19))) {
      roth.dividends(date, true)
      brokerage.dividends(date, false)
    }
    if (date === secondDisneyBuy) {
      brokerage.deposit(date, 40_000)
      post('extra-invest', CHECKING, date, -40_000, 'Vanguard', 'TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS', 'VANGUARD BUY INVESTMENT')
      brokerage.buy(date, asset('DIS'), 40_000)
    }
    if (date === saleOfDisney) brokerage.sell(date, asset('DIS'), 1)
    if (date === addDays(saleOfDisney, 1) || date === addDays(saleOfNvidia, 1)) brokerage.buy(date, asset('VTI'), Math.floor((brokerage.cash - 15_000) / 100) * 100, priceOn('demo-vti', date))
    if (date === saleOfNvidia) brokerage.sell(date, asset('NVDA'), 0.3)

    if (dow === 3 && date >= addMonths(start, 6)) post('farm-box', EVERYDAY_CARD, date, -2850, 'Full Circle Farm Box', 'FOOD_AND_DRINK_GROCERIES', 'FULL CIRCLE FARMS')

    const away = onTrip(date)
    const groceries = roll('groceries')
    if (!away && groceries() < (weekend ? 0.44 : 0.19)) spend('groceries', EVERYDAY_CARD, date, groceries, GROCERS)
    const dining = roll('dining')
    if (dining() < (away ? 0.9 : (dow >= 5 || dow === 0 ? 0.44 : 0.22) * diningBySeason[month - 1]!)) spend('dining', TRAVEL_CARD, date, dining, RESTAURANTS, away ? 1.35 : 1)
    const second = roll('second-meal')
    if (away && second() < 0.6) spend('second-meal', TRAVEL_CARD, date, second, RESTAURANTS)
    const coffee = roll('coffee')
    if (coffee() < (weekend ? 0.16 : 0.2)) spend('coffee', TRAVEL_CARD, date, coffee, COFFEE)
    const gas = roll('gas')
    if (gas() < 0.085) spend('gas', EVERYDAY_CARD, date, gas, GAS)
    const ride = roll('ride')
    if (ride() < (away ? 0.5 : dow >= 5 ? 0.17 : 0.06)) spend('ride', TRAVEL_CARD, date, ride, RIDES)
    const parking = roll('parking')
    if (parking() < 0.07) spend('parking', EVERYDAY_CARD, date, parking, PARKING)
    const shop = roll('shop')
    if (shop() < 0.125 * shoppingBySeason[month - 1]!) spend('shop', EVERYDAY_CARD, date, shop, SHOPS)
    const fun = roll('fun')
    if (fun() < (weekend ? 0.1 : 0.03)) spend('fun', TRAVEL_CARD, date, fun, FUN)
    const health = roll('health')
    if (health() < 0.04) spend('health', EVERYDAY_CARD, date, health, HEALTH)
    if (roll('haircut')() < 0.028) post('haircut', TRAVEL_CARD, date, -between(roll('haircut-price'), 38, 52), 'Union Barbers', 'PERSONAL_CARE_HAIR_AND_BEAUTY', 'SQ *UNION BARBERS')
    const gift = roll('gift')
    if (gift() < (month === 12 && day < 24 ? 0.24 : 0.014)) post('gift', TRAVEL_CARD, date, -between(gift, 22, 88), pick(gift, ['Paper Source', 'Uncommon Goods', 'Bookshop.org']), 'GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES')
    const venmo = roll('venmo')
    if (venmo() < 0.022) post('venmo', CHECKING, date, -between(venmo, 12, 48), 'Venmo', 'TRANSFER_OUT_TRANSFER_OUT_FROM_APPS', 'VENMO PAYMENT 1024')
    if (roll('service')() < 0.0055) post('service', EVERYDAY_CARD, date, -between(roll('service-price'), 72, 320), 'Mission Auto Care', 'GENERAL_SERVICES_AUTOMOTIVE')
    if ((month === 5 || month === 11) && day === 13) post('dentist', EVERYDAY_CARD, date, -4500, 'Bright Smile Dental', 'MEDICAL_DENTAL_CARE')
    if (month === 12 && day === 2) post('giving', TRAVEL_CARD, date, -25_000, 'SF-Marin Food Bank', 'GOVERNMENT_AND_NON_PROFIT_DONATIONS')
    if (roll('return')() < 0.012) post('return', EVERYDAY_CARD, date, between(roll('return-price'), 18, 64), 'Amazon', 'GENERAL_MERCHANDISE_ONLINE_MARKETPLACES', 'AMZN Mktp US REFUND')

    for (const trip of trips) {
      const year = Number(date.slice(0, 4))
      for (const begins of [`${year}-${trip.begins}`, `${year + 1}-${trip.begins}`]) {
        if (trip.flight && date === addDays(begins, -36)) post('flight', TRAVEL_CARD, date, -Math.round(trip.flight * (92 + roll('flight')() * 16)), pick(roll('airline'), ['United Airlines', 'Alaska Airlines', 'Delta Air Lines']), 'TRAVEL_FLIGHTS')
      }
      if (trip.stay && date === `${date.slice(0, 4)}-${trip.begins}`) post('stay', TRAVEL_CARD, date, -Math.round(trip.stay * (88 + roll('stay')() * 24)) * trip.nights, trip.where, 'TRAVEL_LODGING')
    }
    // Something is always still settling on the day the demo is first opened.
    if (date === anchor) spend('fresh-lunch', TRAVEL_CARD, date, roll('fresh-lunch'), RESTAURANTS)
    if (date === anchor || date === addDays(anchor, -1)) {
      spend('fresh-coffee', TRAVEL_CARD, date, roll('fresh-coffee'), COFFEE)
      spend('fresh-shop', EVERYDAY_CARD, date, roll('fresh-shop'), SHOPS)
    }
  }

  const bank = (id: string, name: string, officialName: string, institution: string, mask: string, kind: BankAccount['kind'], subtype: string, balance: number, extra: Partial<BankAccount> = {}): BankAccount =>
    ({ id, name, officialName, institution, mask, kind, subtype, balance, available: null, creditLimit: null, ...extra })
  const card = (id: string, name: string, officialName: string, institution: string, mask: string, limit: number): BankAccount => {
    const balance = posted.get(id)!
    return bank(id, name, officialName, institution, mask, 'credit', 'credit card', balance, { creditLimit: limit, available: limit + balance + (waiting.get(id) ?? 0) })
  }
  const invested = (portfolio: Portfolio, name: string, officialName: string, institution: string, mask: string, subtype: string): BankAccount =>
    bank(portfolio.accountId, name, officialName, institution, mask, 'investment', subtype, portfolio.holdings(today).reduce((total, h) => total + h.value, 0))
  const nextDue = (day: number): IsoDate => dayOfMonth(today) < day ? dateIn(monthOf(today), day) : addMonths(`${monthOf(today)}-01`, 1, day)
  const cardDebt = (index: number, apr: number): BankLiability => {
    const s = statements[index]!
    return { accountId: s.card, apr, minimumPayment: Math.max(3500, Math.round(-posted.get(s.card)! * 0.02)), nextDueDate: nextDue(s.due), isOverdue: false, originalPrincipal: null, ytdInterest: null }
  }
  const loanDebt = (index: number, principal: number): BankLiability => {
    const loan = loans[index]!
    return { accountId: loan.id, apr: loan.rate, minimumPayment: loan.payment, nextDueDate: nextDue(loan.day), isOverdue: false, originalPrincipal: principal, ytdInterest: interest.get(`${loan.id}|${today.slice(0, 4)}`) ?? 0 }
  }
  const investments = (...portfolios: Portfolio[]): BankInvestments => {
    const held = portfolios.flatMap((p) => p.holdings(today))
    const ids = new Set(portfolios.map((p) => p.accountId))
    const moves = activity.filter((a) => ids.has(a.accountId))
    const used = new Set([...held.map((h) => h.securityId), ...moves.map((m) => m.securityId)])
    return {
      securities: [...ASSETS, { id: CASH_ID, ticker: null, name: 'Cash', assetClass: 'cash' as const }].filter((a) => used.has(a.id)).map(({ id, ticker, name, assetClass }) => ({ id, ticker, name, assetClass })),
      prices: prices.filter((p) => used.has(p.securityId)), holdings: held, activity: moves, activitySince: '1900-01-01'
    }
  }
  const batch = (accounts: BankAccount[], more: Partial<BankBatch> = {}): BankBatch => {
    const ids = new Set(accounts.map((a) => a.id))
    return { accounts, transactions: transactions.filter((t) => ids.has(t.accountId)), removed: [], cursor: null, investments: null, liabilities: null, ...more }
  }
  const checking = bank(CHECKING, 'Everyday checking', 'TOTAL CHECKING', 'Chase', '4402', 'cash', 'checking', posted.get(CHECKING)!, { available: posted.get(CHECKING)! })
  const savings = bank(SAVINGS, 'Savings', 'PREMIER SAVINGS', 'Chase', '7731', 'cash', 'savings', posted.get(SAVINGS)!, { available: posted.get(SAVINGS)! })
  return {
    connections: [
      { id: 'demo-chase', institution: 'Chase', batch: batch([checking, savings, card(TRAVEL_CARD, 'Travel card', 'SAPPHIRE PREFERRED', 'Chase', '2087', 1_200_000)], { liabilities: [cardDebt(0, 0.2174)] }) },
      { id: 'demo-amex', institution: 'American Express', batch: batch([card(EVERYDAY_CARD, 'Everyday card', 'BLUE CASH EVERYDAY', 'American Express', '1006', 800_000)], { liabilities: [cardDebt(1, 0.2399)] }) },
      { id: 'demo-fidelity', institution: 'Fidelity', batch: batch([invested(retirement, '401(k)', 'NORTHWIND LABS 401(K) PLAN', 'Fidelity', '5518', '401k')], { investments: investments(retirement) }) },
      { id: 'demo-vanguard', institution: 'Vanguard', batch: batch([invested(roth, 'Roth IRA', 'ROTH IRA BROKERAGE', 'Vanguard', '9034', 'roth'), invested(brokerage, 'Brokerage', 'INDIVIDUAL BROKERAGE', 'Vanguard', '9120', 'brokerage')], { investments: investments(roth, brokerage) }) },
      { id: 'demo-nelnet', institution: 'Nelnet', batch: batch([bank(STUDENT_LOAN, 'Student loan', 'DIRECT CONSOLIDATED LOAN', 'Nelnet', '3320', 'loan', 'student', -loans[0]!.balance)], { liabilities: [loanDebt(0, 3_400_000)] }) },
      { id: 'demo-capital-one', institution: 'Capital One', batch: batch([bank(AUTO_LOAN, 'Auto loan', 'AUTO LOAN', 'Capital One', '8846', 'loan', 'auto', -loans[1]!.balance)], { liabilities: [loanDebt(1, 2_250_000)] }) }
    ],
    snapshots, carValue,
    yearlyInterest: [...interest].map(([key, amount]) => { const [accountId, year] = key.split('|') as [string, string]; return { accountId, year: Number(year), amount } })
  }
}

/** Creates the demo the first time, and adds the days since on later calls. Does nothing when it is up to date. */
export function refreshDemo(db: Database, today: IsoDate, now: string): { added: number; modified: number; removed: number } {
  const total = { added: 0, modified: 0, removed: 0 }
  const through = db.getMeta('demo_through')
  if (through !== null && through >= today) return total
  const first = through === null
  const span: DemoSpan = first
    ? { start: addMonths(`${monthOf(today)}-01`, -24), anchor: today, today }
    : { start: db.getMeta('demo_start')!, anchor: db.getMeta('demo_anchor')!, today }
  const data = generateDemo(span)
  db.transaction(() => {
    for (const { id, institution, batch } of data.connections) {
      if (first) db.run('INSERT INTO connections (id, institution, created_at) VALUES (?, ?, ?)', id, institution, now)
      // A bank the owner removed from the demo stays removed.
      else if (!db.get('SELECT 1 FROM connections WHERE id = ?', id)) continue
      const counts = applyBankBatch(db, id, batch, { today, now, reviewedBefore: first ? addDays(today, -8) : null, snapshots: false })
      total.added += counts.added
      total.modified += counts.modified
    }
    if (first) {
      db.run("INSERT INTO accounts (id, name, kind, subtype, balance, updated_at, position) VALUES (?, '2021 Honda Civic', 'property', 'vehicle', ?, ?, 90)", CAR, data.carValue, now)
    }
    for (const s of data.snapshots) {
      db.run('INSERT INTO snapshots (account_id, date, balance) SELECT id, ?, ? FROM accounts WHERE id = ? AND ? > ? ON CONFLICT DO NOTHING', s.date, s.balance, s.accountId, s.date, through ?? '')
    }
    for (const i of data.yearlyInterest) {
      db.run('INSERT INTO yearly_interest (account_id, year, amount) SELECT id, ?, ? FROM accounts WHERE id = ? ON CONFLICT (account_id, year) DO UPDATE SET amount = excluded.amount', i.year, i.amount, i.accountId)
    }
    if (first) addOwnerChoices(db, today)
    db.setMeta('demo_start', span.start)
    db.setMeta('demo_anchor', span.anchor)
    db.setMeta('demo_through', today)
    db.setMeta('demo_version', DEMO_VERSION)
  })
  return total
}

function addOwnerChoices(db: Database, today: IsoDate): void {
  const rules: [object[], object[]][] = [
    [[{ field: 'merchant', op: 'contains', value: 'venmo' }], [{ type: 'category', categoryId: 'restaurants' }, { type: 'tag', tag: 'Split with friends' }]],
    [[{ field: 'merchant', op: 'contains', value: 'apple.com/bill' }], [{ type: 'category', categoryId: 'subscriptions' }]],
    [[{ field: 'merchant', op: 'contains', value: 'nytimes' }], [{ type: 'category', categoryId: 'subscriptions' }, { type: 'rename', merchant: 'New York Times' }]],
    [[{ field: 'merchant', op: 'equals', value: 'Costco' }, { field: 'amount', op: 'over', value: 12_000 }], [{ type: 'tag', tag: 'Big shop' }]]
  ]
  rules.forEach(([conditions, actions], i) => db.run('INSERT INTO rules (id, priority, conditions, actions) VALUES (?, ?, ?, ?)', `demo-rule-${i + 1}`, i, JSON.stringify(conditions), JSON.stringify(actions)))

  const month = shiftPeriod('month', periodStart('month', today), -11)
  const monthly: [string, number, boolean][] = [
    ['paychecks', 605_000, false], ['rent', 184_000, false], ['gas-electric', 9500, true], ['internet', 6500, false], ['phone', 3000, false], ['insurance', 14_700, false], ['groceries', 60_000, false],
    ['restaurants', 42_000, false], ['coffee', 6500, false], ['auto-payment', 35_300, false], ['student-loans', 28_500, false], ['gas', 14_000, false], ['rideshare', 7000, false], ['shopping', 16_000, true],
    ['clothing', 8000, true], ['subscriptions', 5500, false], ['entertainment', 9000, false], ['travel', 34_000, true], ['fitness', 8800, false], ['medical', 6000, true], ['gifts', 6000, true], ['charity', 5000, false]
  ]
  for (const [id, amount, rolls] of monthly) db.run("INSERT INTO budgets (category_id, period, start, amount, rolls_over) VALUES (?, 'month', ?, ?, ?)", id, month, amount, Number(rolls))
  const week = shiftPeriod('week', periodStart('week', today), -16)
  const weekly: [string, number, boolean][] = [['groceries', 14_500, true], ['restaurants', 10_000, true], ['coffee', 1500, false], ['gas', 3300, false], ['shopping', 4000, true], ['entertainment', 2500, false]]
  for (const [id, amount, rolls] of weekly) db.run("INSERT INTO budgets (category_id, period, start, amount, rolls_over) VALUES (?, 'week', ?, ?, ?)", id, week, amount, Number(rolls))

  const goals = [
    { id: 'demo-goal-emergency', name: 'Emergency fund', emoji: '💰', target: 2_400_000, targetDate: addMonths(today, 8), monthlyContribution: 60_000, funding: { type: 'accounts', accountIds: [SAVINGS] } },
    { id: 'demo-goal-home', name: 'Home down payment', emoji: '🏡', target: 9_000_000, targetDate: addMonths(today, 60), monthlyContribution: 50_000, funding: { type: 'accounts', accountIds: [BROKERAGE] } },
    { id: 'demo-goal-japan', name: 'Two weeks in Japan', emoji: '🗾', target: 550_000, targetDate: addMonths(today, 10), monthlyContribution: 25_000, funding: { type: 'manual', saved: 215_000 } }
  ]
  goals.forEach((goal, i) => db.run('INSERT INTO goals (id, position, body) VALUES (?, ?, ?)', goal.id, i, JSON.stringify(goal)))

  const latest = (merchant: string, skip = 0): string | undefined =>
    db.get<{ id: string }>('SELECT id FROM transactions WHERE bank_merchant = ? AND pending = 0 AND amount < 0 ORDER BY date DESC, id LIMIT 1 OFFSET ?', merchant, skip)?.id
  const edit = (id: string | undefined, sets: string, ...values: (string | number)[]): void => { if (id) db.run(`UPDATE transactions SET ${sets} WHERE id = ?`, ...values, id) }
  edit(latest('Ticketmaster'), 'notes = ?, user_tags = ?', 'Concert with Sam. He owes me for one ticket.', '["Split with friends"]')
  edit(latest('Airbnb'), 'notes = ?, user_tags = ?', 'Cabin weekend', '["Trips"]')
  edit(latest('United Airlines') ?? latest('Alaska Airlines'), 'user_tags = ?', '["Trips"]')
  edit(latest('Target', 1), 'user_category = ?', 'furniture')
  edit(latest('REI'), 'user_category = ?, notes = ?', 'gifts', 'Birthday present for Dad')
  edit(latest('Best Buy'), 'user_excluded = 1, notes = ?', 'Bought for work, already paid back')
  reclassify(db)
  const costco = latest('Costco')
  if (costco) {
    const { amount } = db.get<{ amount: number }>('SELECT amount FROM transactions WHERE id = ?', costco)!
    const household = Math.round(amount * 0.35)
    splitTransaction(db, costco, [{ amount: amount - household, categoryId: 'groceries' }, { amount: household, categoryId: 'shopping' }], today)
  }
  refreshRecurring(db, today)
  for (const { id } of db.all<{ id: string }>("SELECT id FROM recurring WHERE json_extract(body, '$.merchant') NOT IN ('Full Circle Farm Box', '1-800 Contacts', 'TurboTax')")) {
    db.run("INSERT INTO recurring_choices (id, status) VALUES (?, 'confirmed') ON CONFLICT DO NOTHING", id)
  }
}

/** Raise this when the generator changes, so demos already on disk are made again. */
export const DEMO_VERSION = '3'
export const DEMO_BIRTH_YEARS_AGO = 28
export const DEMO_SALARY = 10_400_000

/** A finished example, so the plan page has something to show before the owner starts their own. */
export function demoPlan(seed: PlanSeed, today: IsoDate): Plan {
  const plan = newPlan(seed, { id: 'demo-plan', name: 'My plan', startYear: firstPlanYear(today) })
  const homeId = 'demo-home'
  // The demo really means to buy a home, so the what-if version of that goes.
  const isHomeIdea = (event: PlanEvent): boolean => event.type === 'buyHome'
  const ideaIds = plan.events.filter(isHomeIdea).map((e) => e.id)
  return planSchema.parse({
    ...plan,
    assumptions: { ...plan.assumptions, rothPerYear: 3600 },
    events: [
      ...plan.events.filter((e) => !isHomeIdea(e)),
      { id: homeId, type: 'buyHome', name: 'Buy a home', age: 34, enabled: true, price: 460_000, downPayment: 0.12, closingCosts: 0.03, mortgageRate: 0.0625, termYears: 30, extraMonthly: 0, propertyTax: 0.011, upkeep: 0.01, appreciation: 0.03, replacesRent: true, sellAge: null },
      { id: 'demo-child', type: 'child', name: 'First child', age: 36, enabled: true, monthly: 1300, untilAge: 18, collegePerYear: 22_000, collegeYears: 4 },
      { id: 'demo-crash', type: 'marketCrash', name: 'Market crash', age: 40, enabled: false, drop: 0.35, recoveryYears: 4 }
    ],
    scenarios: [
      ...plan.scenarios.filter((s) => !ideaIds.some((id) => id in s.events)),
      { id: 'demo-keep-renting', name: 'Keep renting', shown: false, changes: {}, events: { [homeId]: false } }
    ]
  })
}
