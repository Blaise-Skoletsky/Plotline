import type { AccountKind, Category, CategoryKind, Cents } from '@shared/types'

const group = (kind: CategoryKind, name: string, rows: [id: string, name: string, emoji: string][]): Category[] =>
  rows.map(([id, label, emoji]) => ({ id, name: label, group: name, kind, emoji, builtin: true }))

export const BUILTIN_CATEGORIES: Category[] = [
  ...group('income', 'Income', [
    ['paychecks', 'Paychecks', '💵'], ['interest', 'Interest', '💸'], ['dividends', 'Dividends', '📈'],
    ['business-income', 'Business income', '💼'], ['tax-refund', 'Tax refund', '🧾'], ['other-income', 'Other income', '💰']
  ]),
  ...group('expense', 'Housing', [
    ['rent', 'Rent', '🏠'], ['mortgage', 'Mortgage', '🏡'], ['home-improvement', 'Home improvement', '🔨']
  ]),
  ...group('expense', 'Bills and utilities', [
    ['gas-electric', 'Gas and electric', '⚡'], ['internet', 'Internet and cable', '🌐'], ['phone', 'Phone', '📱'],
    ['water', 'Water', '💧'], ['garbage', 'Garbage', '🗑️'], ['utilities', 'Other utilities', '🔌'], ['insurance', 'Insurance', '☂️']
  ]),
  ...group('expense', 'Food and dining', [
    ['groceries', 'Groceries', '🍏'], ['restaurants', 'Restaurants and bars', '🍽️'], ['coffee', 'Coffee shops', '☕']
  ]),
  ...group('expense', 'Auto and transport', [
    ['auto-payment', 'Auto payment', '🚗'], ['gas', 'Gas', '⛽'], ['auto-maintenance', 'Auto maintenance', '🔧'],
    ['parking', 'Parking and tolls', '🅿️'], ['rideshare', 'Taxi and ride shares', '🚕'], ['transit', 'Public transit', '🚃']
  ]),
  ...group('expense', 'Shopping', [
    ['shopping', 'Shopping', '🛍️'], ['clothing', 'Clothing', '👕'], ['furniture', 'Furniture and housewares', '🛋️'], ['electronics', 'Electronics', '🖥️']
  ]),
  ...group('expense', 'Travel and lifestyle', [
    ['travel', 'Travel and vacation', '🏝️'], ['entertainment', 'Entertainment', '🎟️'], ['subscriptions', 'Subscriptions', '📺'],
    ['personal', 'Personal care', '💇'], ['pets', 'Pets', '🐶']
  ]),
  ...group('expense', 'Health and wellness', [
    ['medical', 'Medical', '💊'], ['dentist', 'Dentist', '🦷'], ['fitness', 'Fitness', '💪']
  ]),
  ...group('expense', 'Children and education', [
    ['child-care', 'Child care', '👶'], ['education', 'Education', '🏫'], ['student-loans', 'Student loans', '🎓']
  ]),
  ...group('expense', 'Gifts and donations', [
    ['gifts', 'Gifts', '🎁'], ['charity', 'Charity', '🎗️']
  ]),
  ...group('expense', 'Financial', [
    ['loan-payment', 'Loan payment', '🏦'], ['taxes', 'Taxes', '🏛️'], ['fees', 'Bank fees', '🧮'],
    ['professional-services', 'Financial and legal services', '🗄️'], ['cash', 'Cash and ATM', '🏧']
  ]),
  ...group('expense', 'Other', [
    ['uncategorized', 'Uncategorized', '❓'], ['miscellaneous', 'Miscellaneous', '🧩']
  ]),
  ...group('transfer', 'Transfers', [
    ['transfer', 'Transfer', '🔁'], ['credit-card-payment', 'Credit card payment', '💳'], ['investing', 'Savings and investing', '🌱']
  ])
]

export const RENT_CATEGORIES = ['rent']
/** Spending that pays down something owed. Plans count these as debts, not living costs. */
export const DEBT_CATEGORIES = ['mortgage', 'auto-payment', 'student-loans', 'loan-payment']
/** Spending that can be itemized. Mortgage interest is read from the loan itself. */
export const DEDUCTIBLE_CATEGORIES = ['charity', 'medical', 'dentist']
/** Visited often at irregular prices, so they need steady amounts to be called recurring. */
export const EVERYDAY_CATEGORIES = new Set(['groceries', 'restaurants', 'coffee', 'gas', 'shopping', 'clothing', 'parking', 'rideshare', 'cash', 'transit', 'travel', 'gifts', 'entertainment'])

const BY_PRIMARY: Record<string, string> = {
  INCOME: 'other-income', LOAN_DISBURSEMENTS: 'transfer', LOAN_PAYMENTS: 'loan-payment', TRANSFER_IN: 'transfer', TRANSFER_OUT: 'transfer',
  BANK_FEES: 'fees', ENTERTAINMENT: 'entertainment', FOOD_AND_DRINK: 'restaurants', GENERAL_MERCHANDISE: 'shopping',
  HOME_IMPROVEMENT: 'home-improvement', MEDICAL: 'medical', PERSONAL_CARE: 'personal', GENERAL_SERVICES: 'miscellaneous',
  GOVERNMENT_AND_NON_PROFIT: 'miscellaneous', TRANSPORTATION: 'transit', TRAVEL: 'travel', RENT_AND_UTILITIES: 'utilities'
}

/** Only where the detailed code says more than the primary one. */
const BY_DETAILED: Record<string, string> = {
  INCOME_SALARY: 'paychecks', INCOME_WAGES: 'paychecks', INCOME_MILITARY: 'paychecks', INCOME_DIVIDENDS: 'dividends', INCOME_INTEREST_EARNED: 'interest',
  INCOME_TAX_REFUND: 'tax-refund', INCOME_CONTRACTOR: 'business-income', INCOME_GIG_ECONOMY: 'business-income', INCOME_RENTAL: 'business-income',
  LOAN_PAYMENTS_CAR_PAYMENT: 'auto-payment', LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: 'credit-card-payment',
  LOAN_PAYMENTS_MORTGAGE_PAYMENT: 'mortgage', LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT: 'student-loans',
  TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS: 'investing', TRANSFER_IN_SAVINGS: 'investing',
  TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS: 'investing', TRANSFER_OUT_SAVINGS: 'investing', TRANSFER_OUT_WITHDRAWAL: 'cash',
  ENTERTAINMENT_MUSIC_AND_AUDIO: 'subscriptions', ENTERTAINMENT_TV_AND_MOVIES: 'subscriptions',
  FOOD_AND_DRINK_COFFEE: 'coffee', FOOD_AND_DRINK_GROCERIES: 'groceries',
  GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES: 'clothing', GENERAL_MERCHANDISE_ELECTRONICS: 'electronics',
  GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES: 'gifts', GENERAL_MERCHANDISE_PET_SUPPLIES: 'pets', HOME_IMPROVEMENT_FURNITURE: 'furniture',
  MEDICAL_DENTAL_CARE: 'dentist', MEDICAL_VETERINARY_SERVICES: 'pets', PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS: 'fitness',
  GENERAL_SERVICES_ACCOUNTING_AND_FINANCIAL_PLANNING: 'professional-services', GENERAL_SERVICES_CONSULTING_AND_LEGAL: 'professional-services',
  GENERAL_SERVICES_AUTOMOTIVE: 'auto-maintenance', GENERAL_SERVICES_CHILDCARE: 'child-care', GENERAL_SERVICES_EDUCATION: 'education',
  GENERAL_SERVICES_INSURANCE: 'insurance', GOVERNMENT_AND_NON_PROFIT_DONATIONS: 'charity', GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT: 'taxes',
  TRANSPORTATION_GAS: 'gas', TRANSPORTATION_PARKING: 'parking', TRANSPORTATION_TOLLS: 'parking', TRANSPORTATION_TAXIS_AND_RIDE_SHARES: 'rideshare',
  RENT_AND_UTILITIES_GAS_AND_ELECTRICITY: 'gas-electric', RENT_AND_UTILITIES_INTERNET_AND_CABLE: 'internet', RENT_AND_UTILITIES_RENT: 'rent',
  RENT_AND_UTILITIES_SEWAGE_AND_WASTE_MANAGEMENT: 'garbage', RENT_AND_UTILITIES_TELEPHONE: 'phone', RENT_AND_UTILITIES_WATER: 'water'
}

/** First match wins. Used only when the bank gave no usable category. */
const BY_KEYWORD: [RegExp, string][] = [
  [/payment.*thank you|(credit card|card|crd) ?(pmt|payment)/, 'credit-card-payment'],
  [/payroll|direct dep|salary|paycheck/, 'paychecks'],
  [/interest (paid|payment|earned)|intrst/, 'interest'],
  [/\b(transfer|xfer|zelle|venmo|cash app|paypal)\b/, 'transfer'],
  [/\brent\b|apartments?\b|property m(ana)?ge?m(en)?t/, 'rent'],
  [/mortgage/, 'mortgage'],
  [/student ln|student loan|nelnet|mohela|navient|aidvantage/, 'student-loans'],
  [/auto (loan|finance|pay)|car payment/, 'auto-payment'],
  [/trader joe|whole foods|safeway|kroger|aldi|publix|wegmans|h-?e-?b\b|costco|grocer|market basket|sprouts/, 'groceries'],
  [/starbucks|coffee|espresso|dunkin|peet'?s|cafe\b/, 'coffee'],
  [/doordash|uber eats|grubhub|mcdonald|chipotle|sweetgreen|pizza|taco|sushi|restaurant|grill|kitchen|\bbar\b|burger|kfc|bakery/, 'restaurants'],
  [/\buber|lyft|taxi/, 'rideshare'],
  [/shell|chevron|exxon|mobil\b|\bbp\b|arco|76 gas|fuel/, 'gas'],
  [/parking|parkmobile|\btoll|fastrak|e-?zpass/, 'parking'],
  [/netflix|spotify|hulu|disney\+|youtube|apple\.com\/bill|icloud|patreon|\bhbo|audible/, 'subscriptions'],
  [/airlines?|airways|airbnb|hotel|marriott|hilton|expedia|booking\.com/, 'travel'],
  [/gym|fitness|yoga|climbing|equinox|peloton/, 'fitness'],
  [/pharmacy|walgreens|cvs|clinic|medical|hospital/, 'medical'],
  [/dental|dentist|orthodont/, 'dentist'],
  [/geico|state farm|progressive|allstate|lemonade|insurance/, 'insurance'],
  [/comcast|xfinity|spectrum|internet/, 'internet'],
  [/verizon|t-?mobile|at&t|mint mobile/, 'phone'],
  [/electric|pg&e|con ?ed|power|energy/, 'gas-electric'],
  [/amazon|target|walmart|etsy|ebay/, 'shopping'],
  [/best buy|apple store/, 'electronics'],
  [/\birs\b|franchise tax|tax payment/, 'taxes'],
  [/\batm(\b|\d)|cash withdrawal/, 'cash'],
  [/\bfee\b/, 'fees'],
  // Plenty of bills are paid this way too, so it only means a card when nothing above knew the merchant.
  [/automatic payment|autopay|\bepay/, 'credit-card-payment']
]

/** Plaid's way of saying it does not know, so the merchant's name is the better clue. */
const UNSURE = /^TRANSFER_(IN|OUT)_OTHER|^OTHER/

export interface BankFacts {
  merchant: string
  originalName: string
  amount: Cents
  accountKind: AccountKind
  primary: string | null
  detailed: string | null
}

/** The category for a transaction nobody has edited, and whether Plaid's label, the name or neither settled it. */
export function bankCategory(facts: BankFacts): { categoryId: string; clue: 'plaid' | 'name' | 'none' } {
  const { primary, detailed, amount, accountKind } = facts
  // A payment that shows up on the card or loan itself is the far side of one already counted where the money left.
  if ((accountKind === 'credit' || accountKind === 'loan') && (primary === 'LOAN_PAYMENTS' || (primary === 'TRANSFER_IN' && amount > 0))) {
    return { categoryId: accountKind === 'credit' ? 'credit-card-payment' : 'transfer', clue: 'plaid' }
  }
  const mapped = (detailed && BY_DETAILED[detailed]) || (primary && BY_PRIMARY[primary])
  if (mapped && !UNSURE.test(detailed ?? '')) return { categoryId: mapped, clue: 'plaid' }
  const text = `${facts.merchant} ${facts.originalName}`.toLowerCase()
  const keyword = BY_KEYWORD.find(([pattern]) => pattern.test(text))?.[1]
  if (keyword) return { categoryId: keyword, clue: 'name' }
  if (mapped) return { categoryId: mapped, clue: 'plaid' }
  return { categoryId: amount > 0 && accountKind === 'cash' ? 'other-income' : 'uncategorized', clue: 'none' }
}

const readable = (code: string): string => code.toLowerCase().replaceAll('_', ' ')

/** Plaid's label in words: "Transfer in, deposit". */
export function bankLabel(primary: string | null, detailed: string | null): string | null {
  if (!primary) return null
  const detail = detailed?.startsWith(`${primary}_`) ? detailed.slice(primary.length + 1) : null
  const text = detail ? `${readable(primary)}, ${readable(detail)}` : readable(primary)
  return text[0]!.toUpperCase() + text.slice(1)
}
