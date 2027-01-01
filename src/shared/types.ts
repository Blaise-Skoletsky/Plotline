/**
 * The contract between the main process (SQLite, Plaid) and the renderer (React).
 * Money is integer cents. Dates are 'YYYY-MM-DD'. Months are 'YYYY-MM'.
 * Signed amounts are from the owner's side: money in is positive, money out is negative.
 */
import type { Plan, PlanSeed } from './plan'

export type Cents = number
export type IsoDate = string
export type IsoMonth = string

/** Demo and live data live in separate database files, so they can never mix. */
export type Profile = 'demo' | 'live'

export type AccountKind = 'cash' | 'credit' | 'investment' | 'loan' | 'property' | 'other'

export interface Account {
  id: string
  name: string
  officialName: string | null
  institution: string | null
  mask: string | null
  kind: AccountKind
  subtype: string
  /** Signed: what is owed is negative, so net worth is a plain sum. */
  balance: Cents
  available: Cents | null
  creditLimit: Cents | null
  hidden: boolean
  source: { type: 'manual' } | { type: 'plaid'; connectionId: string }
  updatedAt: string
  /** One point per week, oldest first, ending today. */
  trend: Cents[]
}

export interface Connection {
  id: string
  institution: string
  status: { type: 'ok' } | { type: 'needs_login' } | { type: 'error'; message: string }
  lastSyncedAt: string | null
  accountCount: number
}

export type CategoryKind = 'income' | 'expense' | 'transfer'

export interface Category {
  id: string
  name: string
  group: string
  kind: CategoryKind
  emoji: string
  builtin: boolean
}

export interface Transaction {
  id: string
  accountId: string
  accountName: string
  date: IsoDate
  merchant: string
  /** Text exactly as the bank sent it. */
  originalName: string
  amount: Cents
  categoryId: string
  /** Why it has this category. 'user' always wins and is never overwritten by a sync. */
  categorySource: 'plaid' | 'rule' | 'user'
  notes: string
  pending: boolean
  reviewed: boolean
  /** Hidden from budgets, cash flow and reports. */
  excluded: boolean
  recurringId: string | null
  tags: string[]
  splitParentId: string | null
  /** Added by hand, so it can be deleted. */
  manual: boolean
  /** What Plaid called it, and what its category came from before any rule or edit. Null when it was added by hand. */
  bank: { label: string | null; clue: 'plaid' | 'name' | 'none' } | null
}

/** How reports treat a transaction. `excluded` is one the owner left out, whatever its category. */
export type Counted = 'income' | 'expense' | 'transfer' | 'excluded'

export interface TransactionFilter {
  search?: string
  accountIds?: string[]
  categoryIds?: string[]
  from?: IsoDate
  to?: IsoDate
  minAbs?: Cents
  maxAbs?: Cents
  unreviewedOnly?: boolean
  recurringId?: string
  /** Exact names, as shown. */
  merchants?: string[]
  /** Any of these. */
  tags?: string[]
  counted?: Counted
  sort?: 'date' | 'amount' | 'merchant'
  descending?: boolean
  limit?: number
  offset?: number
}

export interface TransactionPage {
  rows: Transaction[]
  total: number
  sumIn: Cents
  sumOut: Cents
}

export interface TransactionPatch {
  categoryId?: string
  merchant?: string
  notes?: string
  reviewed?: boolean
  excluded?: boolean
  tags?: string[]
}

export type RuleCondition =
  | { field: 'merchant'; op: 'contains' | 'equals'; value: string }
  | { field: 'amount'; op: 'over' | 'under' | 'equals'; value: Cents }
  | { field: 'account'; op: 'is'; value: string }
  | { field: 'direction'; op: 'is'; value: 'in' | 'out' }

export type RuleAction =
  | { type: 'category'; categoryId: string }
  | { type: 'rename'; merchant: string }
  | { type: 'tag'; tag: string }
  | { type: 'exclude' }

/** Every condition must match. Rules run in priority order; the first to set a field wins. A new rule goes to the top. */
export interface Rule {
  id: string
  priority: number
  conditions: RuleCondition[]
  actions: RuleAction[]
}
export type RuleDraft = Omit<Rule, 'id' | 'priority'> & { id?: string }

export type Cadence = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly'

export interface Recurring {
  id: string
  merchant: string
  categoryId: string
  accountId: string
  cadence: Cadence
  /** Signed typical amount. */
  amount: Cents
  lastAmount: Cents
  lastDate: IsoDate
  nextDate: IsoDate
  /** Set when the last charge moved more than 5% from the usual one. */
  priceChange: { from: Cents; to: Cents } | null
  status: 'detected' | 'confirmed' | 'dismissed'
  occurrences: number
}

export type BudgetPeriod = 'month' | 'week'

export interface BudgetLine {
  category: Category
  budget: Cents
  /** False until an amount is saved for it, so a saved zero can be told from no amount. */
  isSet: boolean
  /** Positive = spent (or earned, for income categories). */
  actual: Cents
  /** Carried in from the previous period, when the line rolls over. */
  rollover: Cents
  rollsOver: boolean
  average: Cents
}
export interface BudgetView {
  period: BudgetPeriod
  start: IsoDate
  end: IsoDate
  income: BudgetLine[]
  expenses: BudgetLine[]
  daysLeft: number
}

export interface Goal {
  id: string
  name: string
  emoji: string
  target: Cents
  targetDate: IsoDate | null
  monthlyContribution: Cents
  /** Progress is the linked accounts' balance, or a number typed in by hand. */
  funding: { type: 'accounts'; accountIds: string[] } | { type: 'manual'; saved: Cents }
  saved: Cents
}
export type GoalDraft = Omit<Goal, 'id' | 'saved'> & { id?: string }

export interface Holding {
  id: string
  accountId: string
  accountName: string
  ticker: string | null
  name: string
  assetClass: 'stock' | 'etf' | 'mutual fund' | 'bond' | 'crypto' | 'cash' | 'other'
  quantity: number
  price: number
  value: Cents
  costBasis: Cents | null
  /** Change since the previous close we have on file. Null when there is only one price. */
  dayChange: Cents | null
  prices: { date: IsoDate; price: number }[]
}

export interface InvestmentActivity {
  id: string
  accountName: string
  date: IsoDate
  type: 'buy' | 'sell' | 'dividend' | 'interest' | 'fee' | 'transfer'
  ticker: string | null
  name: string
  quantity: number
  amount: Cents
}

export interface Portfolio {
  holdings: Holding[]
  activity: InvestmentActivity[]
  history: { date: IsoDate; value: Cents }[]
}

export interface Debt {
  accountId: string
  name: string
  type: 'credit card' | 'student loan' | 'mortgage' | 'auto loan' | 'other'
  /** Positive amount owed. */
  owed: Cents
  /** Fraction, 0.2099 = 20.99%. */
  apr: number | null
  minimumPayment: Cents | null
  nextDueDate: IsoDate | null
  isOverdue: boolean
  creditLimit: Cents | null
  originalPrincipal: Cents | null
  ytdInterest: Cents | null
}

/** A loan known only from its payments. */
export interface UnseenLoan { type: Exclude<Debt['type'], 'credit card'>; merchant: string; date: IsoDate; paid: Cents }

export interface NetWorthPoint {
  date: IsoDate
  assets: Cents
  /** Negative. */
  debts: Cents
  net: Cents
}

export interface CashFlowMonth {
  month: IsoMonth
  income: Cents
  /** Positive amount spent. */
  expenses: Cents
}
export interface CategoryTotal {
  category: Category
  /** Positive for spending in expense categories and earnings in income categories. */
  total: Cents
  count: number
}
export interface CashFlow {
  months: CashFlowMonth[]
  byCategory: CategoryTotal[]
  byMerchant: { merchant: string; total: Cents; count: number }[]
}

export type ReportFilter = Pick<TransactionFilter, 'accountIds' | 'categoryIds' | 'merchants' | 'tags' | 'minAbs' | 'maxAbs'>
export interface ReportSpan { from: IsoDate; to: IsoDate; name: string }
export interface ReportInput {
  by: 'category' | 'group' | 'merchant'
  span: ReportSpan
  before: ReportSpan
  /** The bars. Together they cover `span` once. */
  buckets: ReportSpan[]
  filter: ReportFilter
}
export interface ReportRow {
  /** A category id, a group name or a merchant name. */
  id: string
  name: string
  emoji: string | null
  /** The categories counted in it, for opening its transactions. */
  categoryIds: string[]
  /** Positive for spending on the spending side and for earnings on the income side. */
  total: Cents
  count: number
  before: Cents
  /** One per bucket. They add up to `total`. */
  parts: Cents[]
}
export interface ReportSide {
  total: Cents
  before: Cents
  /** Largest first. They add up to `total`. */
  rows: ReportRow[]
  /** Totals over the last 12 months without any filter, so colors can stay put. */
  usual: Record<string, Cents>
}
export interface Report {
  /** What was asked, so a screen still showing the last answer labels it correctly. */
  asked: ReportInput
  income: ReportSide
  expense: ReportSide
  /** Rows that fit the filter and dates but are not counted. */
  leftOut: { transfers: number; excluded: number; hiddenAccounts: number }
}

/** What the accounts say about a tax year. The estimate itself is shared/tax.ts. */
export interface TaxFacts {
  year: number
  /** Paychecks as they landed, after withholding. */
  netWages: Cents
  interest: Cents
  dividends: Cents
  realizedShortTerm: Cents
  realizedLongTerm: Cents
  /** True when some sales had no cost basis on file. */
  gainsIncomplete: boolean
  mortgageInterest: Cents
  studentLoanInterest: Cents
  taxPayments: Cents
  deductibleSpending: { category: Category; total: Cents }[]
}

export type FilingStatus = 'single' | 'married' | 'head'

export interface Settings {
  theme: 'system' | 'light' | 'dark'
  filingStatus: FilingStatus
  stateTaxRate: number
  birthYear: number | null
  /** Gross yearly salary, when the owner has typed it in. */
  grossSalary: Cents | null
  retirementContributionRate: number
}

export interface Security {
  /** `lost` means there is data here that this system account cannot open. */
  state: 'open' | 'locked' | 'lost'
  hasPassword: boolean
}
/** Rates and minimums the bank did not send, typed in by the owner, by account id. */
export type DebtTerms = Record<string, { apr?: number; minimum?: Cents }>

export interface AppStatus {
  version: string
  profile: Profile
  /** `environment` is null until there are keys. `readableFile` is a plain text copy of them left by a version before 0.4. */
  plaid: { environment: 'sandbox' | 'production' | null; readableFile: string | null }
}

export interface SyncReport {
  connections: number
  added: number
  modified: number
  removed: number
  errors: { institution: string; message: string }[]
}

export interface Api {
  /** While the state is not `open`, only this, unlock and startOver answer. */
  getSecurity(): Security
  unlock(password: string): void
  /** Closes the data until the password is typed. Does nothing without a password. */
  lock(): void
  /** Null for `next` takes the password away. */
  setPassword(input: { current: string | null; next: string | null }): void
  /** Moves data that cannot be opened to a folder beside it, and begins empty. Deletes nothing. */
  startOver(): void
  createBackup(input: { password: string }): { type: 'saved'; path: string } | { type: 'cancelled' }
  /** Replaces the owner's data. What was there is kept until the next restore. */
  restoreBackup(input: { password: string }): { type: 'restored' } | { type: 'cancelled' }
  /** Disconnects every bank at Plaid, then deletes all data. With `anyway`, a bank that cannot be reached does not stop it. */
  deleteEverything(input: { anyway: boolean }): { type: 'deleted' } | { type: 'still connected'; banks: string[] }

  getStatus(): AppStatus
  setProfile(profile: Profile): AppStatus

  getSettings(): Settings
  saveSettings(patch: Partial<Settings>): Settings

  /** Tests the keys with Plaid, finds out which environment they are for, and stores them encrypted. */
  savePlaidKeys(input: { clientId: string; secret: string }): AppStatus
  deleteReadableKeys(): void
  /** Of the connections Plaid's Trial plan allows, as counted on this computer. Null for made-up banks. */
  getConnectionsUsed(): { used: number; limit: number } | null

  listConnections(): Connection[]
  /** Opens Plaid's own page in the browser and resolves once the owner finishes there. Pass a connection id to sign in to that bank again. A bank that is already here comes back as `duplicate` and is not added. */
  connectBank(connectionId?: string): { type: 'connected' | 'duplicate'; institution: string } | { type: 'cancelled' }
  /** Ends a waiting connectBank, which then resolves as cancelled. Does nothing when none is waiting. */
  cancelConnect(): void
  /** Sandbox only: adds a fake bank without the browser step. */
  connectSandboxBank(): { type: 'connected'; institution: string }
  removeConnection(id: string): void
  sync(): SyncReport

  listAccounts(): Account[]
  updateAccount(input: { id: string; name?: string; hidden?: boolean }): void
  addManualAccount(input: { name: string; kind: AccountKind; subtype: string; balance: Cents }): void
  setManualBalance(input: { id: string; balance: Cents }): void
  deleteManualAccount(id: string): void
  getNetWorth(input: { from: IsoDate }): NetWorthPoint[]

  listTransactions(filter: TransactionFilter): TransactionPage
  updateTransactions(input: { ids: string[]; patch: TransactionPatch }): void
  addTransaction(input: { accountId: string; date: IsoDate; merchant: string; amount: Cents; categoryId: string }): void
  /** Only for transactions added by hand. */
  deleteTransaction(id: string): void
  /** Parts must add up to the original amount. An empty list undoes the split. */
  splitTransaction(input: { id: string; parts: { amount: Cents; categoryId: string }[] }): void
  exportTransactions(filter: TransactionFilter): { type: 'saved'; path: string } | { type: 'cancelled' }

  listCategories(): Category[]
  saveCategory(input: Omit<Category, 'id' | 'builtin'> & { id?: string }): Category
  deleteCategory(input: { id: string; moveTo: string }): void

  listRules(): Rule[]
  /** Saves the rule and applies it to past transactions the owner has not set by hand. */
  saveRule(draft: RuleDraft): { changed: number }
  previewRule(draft: RuleDraft): { matches: number; sample: Transaction[] }
  deleteRule(id: string): void
  reorderRules(ids: string[]): void

  listRecurring(): Recurring[]
  /** Marks this transaction's merchant as recurring by hand. */
  addRecurring(input: { transactionId: string; cadence: Cadence }): void
  updateRecurring(input: { id: string; status?: Recurring['status']; cadence?: Cadence }): void

  getBudget(input: { period: BudgetPeriod; start: IsoDate }): BudgetView
  setBudget(input: { categoryId: string; period: BudgetPeriod; amount: Cents; rollsOver: boolean }): void

  listGoals(): Goal[]
  saveGoal(draft: GoalDraft): void
  deleteGoal(id: string): void

  getPortfolio(): Portfolio
  listDebts(): Debt[]
  listUnseenLoans(): UnseenLoan[]
  /** Stops pointing this kind of loan out. */
  ignoreUnseenLoan(type: UnseenLoan['type']): void
  getDebtTerms(): DebtTerms
  saveDebtTerms(terms: DebtTerms): void
  getCashFlow(input: { from: IsoDate; to: IsoDate }): CashFlow
  getReport(input: ReportInput): Report
  /** The table of one side, with a column for each bar. */
  exportReport(input: ReportInput & { side: 'income' | 'expense' }): { type: 'saved'; path: string } | { type: 'cancelled' }
  saveChart(input: { png: Uint8Array }): { type: 'saved'; path: string } | { type: 'cancelled' }
  /** Names and tags in use, in alphabetical order. */
  listFilterChoices(): { merchants: string[]; tags: string[] }
  /** Deposits filed as transfers with no matching transfer out of another account, so they may be income. */
  listDeposits(input: { from: IsoDate; to: IsoDate }): Transaction[]
  getTaxFacts(input: { year: number }): TaxFacts

  listPlans(): Plan[]
  savePlan(plan: Plan): void
  deletePlan(id: string): void
  /** Balances, income and spending read from the accounts, for starting a plan. */
  getPlanSeed(): PlanSeed
}

export type ApiMethod = keyof Api
export type ApiInput<M extends ApiMethod> = Parameters<Api[M]>
export type ApiOutput<M extends ApiMethod> = Awaited<ReturnType<Api[M]>>
/** What the main process implements: the same methods, sync or async. */
export type ApiHandlers = {
  [M in ApiMethod]: (...input: ApiInput<M>) => ApiOutput<M> | Promise<ApiOutput<M>>
}
/** What the renderer calls. */
export type ApiClient = { [M in ApiMethod]: (...input: ApiInput<M>) => Promise<ApiOutput<M>> }
export type ApiResult = { ok: true; value: unknown } | { ok: false; message: string }
