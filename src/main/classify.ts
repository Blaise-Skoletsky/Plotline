import type { AccountKind, Cents, Rule, RuleCondition, Transaction } from '@shared/types'
import { bankCategory } from './categories'
import type { Database } from './db'

export interface Facts {
  accountId: string
  accountKind: AccountKind
  amount: Cents
  originalName: string
  bankMerchant: string
  primary: string | null
  detailed: string | null
  userCategory: string | null
  userMerchant: string | null
  userExcluded: boolean | null
  userTags: string[] | null
}
export interface Classified {
  merchant: string
  categoryId: string
  categorySource: Transaction['categorySource']
  excluded: boolean
  tags: string[]
}

function matches(condition: RuleCondition, facts: Facts): boolean {
  switch (condition.field) {
    case 'merchant': {
      const wanted = condition.value.trim().toLowerCase()
      const names = [facts.userMerchant, facts.bankMerchant, facts.originalName].filter((n) => n !== null).map((n) => n.toLowerCase())
      return wanted !== '' && names.some((n) => condition.op === 'equals' ? n === wanted : n.includes(wanted))
    }
    case 'amount': {
      const size = Math.abs(facts.amount)
      const wanted = Math.abs(condition.value)
      return condition.op === 'over' ? size > wanted : condition.op === 'under' ? size < wanted : size === wanted
    }
    case 'account':
      return facts.accountId === condition.value
    case 'direction':
      return facts.amount > 0 === (condition.value === 'in')
  }
}

export const ruleMatches = (rule: Pick<Rule, 'conditions'>, facts: Facts): boolean =>
  rule.conditions.length > 0 && rule.conditions.every((c) => matches(c, facts))

/** The owner's edit, then the first rule that sets the field, then the bank. `rules` must be in priority order. */
export function classify(facts: Facts, rules: Pick<Rule, 'conditions' | 'actions'>[]): Classified {
  let category: string | undefined
  let merchant: string | undefined
  let excluded = false
  const tags = new Set<string>()
  for (const rule of rules) {
    if (!ruleMatches(rule, facts)) continue
    for (const action of rule.actions) {
      if (action.type === 'category') category ??= action.categoryId
      else if (action.type === 'rename') merchant ??= action.merchant
      else if (action.type === 'tag') tags.add(action.tag)
      else excluded = true
    }
  }
  return {
    merchant: facts.userMerchant ?? merchant ?? facts.bankMerchant,
    categoryId: facts.userCategory ?? category ?? bankCategory({ ...facts, merchant: facts.bankMerchant }).categoryId,
    categorySource: facts.userCategory ? 'user' : category ? 'rule' : 'plaid',
    excluded: facts.userExcluded ?? excluded,
    tags: facts.userTags ?? [...tags]
  }
}

interface FactRow {
  id: string; accountId: string; accountKind: AccountKind; amount: number; originalName: string; bankMerchant: string
  primary: string | null; detailed: string | null; userCategory: string | null; userMerchant: string | null; userExcluded: number | null; userTags: string | null
  merchant: string; categoryId: string; categorySource: string; excluded: number; tags: string
}

const FACTS = `
  SELECT t.id, t.account_id AS accountId, a.kind AS accountKind, t.amount, t.original_name AS originalName, t.bank_merchant AS bankMerchant,
    t.bank_primary AS "primary", t.bank_detailed AS detailed, t.user_category AS userCategory, t.user_merchant AS userMerchant,
    t.user_excluded AS userExcluded, t.user_tags AS userTags, t.merchant, t.category_id AS categoryId, t.category_source AS categorySource, t.excluded, t.tags
  FROM transactions t JOIN accounts a ON a.id = t.account_id`

const toFacts = (row: FactRow): Facts => ({
  ...row,
  userExcluded: row.userExcluded === null ? null : row.userExcluded === 1,
  userTags: row.userTags === null ? null : JSON.parse(row.userTags) as string[]
})

export function readRules(db: Database): Rule[] {
  return db.all<{ id: string; priority: number; conditions: string; actions: string }>('SELECT * FROM rules ORDER BY priority')
    .map((r) => ({ id: r.id, priority: r.priority, conditions: JSON.parse(r.conditions), actions: JSON.parse(r.actions) }))
}

/** Ids of the transactions a rule's conditions match, newest first. */
export function matchingIds(db: Database, rule: Pick<Rule, 'conditions'>): string[] {
  return db.all<FactRow>(`${FACTS} WHERE t.is_split = 0 ORDER BY t.date DESC, t.id`).filter((row) => ruleMatches(rule, toFacts(row))).map((row) => row.id)
}

/** Works out every transaction again and writes the ones that came out different. Safe to repeat. */
export function reclassify(db: Database, ids?: string[]): number {
  const rules = readRules(db)
  const rows = ids ? ids.flatMap((id) => db.all<FactRow>(`${FACTS} WHERE t.id = ?`, id)) : db.all<FactRow>(FACTS)
  let changed = 0
  for (const row of rows) {
    const next = classify(toFacts(row), rules)
    const tags = JSON.stringify(next.tags)
    if (next.merchant === row.merchant && next.categoryId === row.categoryId && next.categorySource === row.categorySource
      && Number(next.excluded) === row.excluded && tags === row.tags) continue
    db.run('UPDATE transactions SET merchant = ?, category_id = ?, category_source = ?, excluded = ?, tags = ? WHERE id = ?',
      next.merchant, next.categoryId, next.categorySource, Number(next.excluded), tags, row.id)
    changed++
  }
  return changed
}
