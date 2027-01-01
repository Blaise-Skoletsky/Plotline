import { useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { Account, Category, Rule, RuleAction, RuleCondition, RuleDraft } from '@shared/types'
import { Button, Dialog, ErrorNote, NumberInput } from '@ui'
import { useApi, useChange } from '../data'
import { moneyExact, shortDate } from '../format'
import { CategoryField, useCategories } from './CategoryPicker'
import { count, flowText, useDebounced } from './TransactionHelpers'

const joined = (parts: ReactNode[]) => parts.map((p, i) => <span key={i}>{i > 0 && (i === parts.length - 1 ? ' and ' : ', ')}{p}</span>)

/** "If the name contains Amazon, set the category to Shopping." */
export function RuleSentence({ rule, categories, accounts }: { rule: Pick<Rule, 'conditions' | 'actions'>; categories: Map<string, Category>; accounts: Account[] }) {
  const conditions = rule.conditions.map((c) =>
    c.field === 'merchant' ? <>the name {c.op === 'equals' ? 'is' : 'contains'} <b>{c.value}</b></>
      : c.field === 'amount' ? <>the amount is {c.op === 'equals' ? 'exactly' : c.op} <b>{moneyExact(c.value)}</b></>
        : c.field === 'direction' ? <>it is <b>money {c.value}</b></>
          : <>the account is <b>{accounts.find((a) => a.id === c.value)?.name ?? 'a removed account'}</b></>)
  const actions = rule.actions.map((a) =>
    a.type === 'category' ? <>set the category to <b>{categories.get(a.categoryId)?.name ?? 'a deleted category'}</b></>
      : a.type === 'rename' ? <>rename it to <b>{a.merchant}</b></>
        : a.type === 'tag' ? <>tag it <b>{a.tag}</b></>
          : <>leave it out of budgets and reports</>)
  return <>If {joined(conditions)}, {joined(actions)}.</>
}

type DraftCondition = { field: 'merchant'; op: 'contains' | 'equals'; value: string } | { field: 'amount'; op: 'over' | 'under' | 'equals'; value: number | null } | Extract<RuleCondition, { field: 'account' | 'direction' }>
type DraftAction = { type: 'category'; categoryId: string | null } | Exclude<RuleAction, { type: 'category' }>
type Keyed<T> = T & { key: number }

const doneCondition = (c: DraftCondition): RuleCondition[] =>
  c.field === 'direction' ? [c] : c.field === 'amount' ? (c.value ? [{ field: 'amount', op: c.op, value: c.value }] : []) : c.value.trim() ? [{ ...c, value: c.value.trim() }] : []
const doneAction = (a: DraftAction): RuleAction[] =>
  a.type === 'category' ? (a.categoryId ? [{ type: 'category', categoryId: a.categoryId }] : [])
    : a.type === 'rename' ? (a.merchant.trim() ? [{ type: 'rename', merchant: a.merchant.trim() }] : [])
      : a.type === 'tag' ? (a.tag.trim() ? [{ type: 'tag', tag: a.tag.trim() }] : []) : [a]
const strip = <T extends object>(item: Keyed<T>): T => { const { key: _, ...rest } = item; return rest as unknown as T }

const blankCondition = (field: string, account: string): DraftCondition => field === 'amount' ? { field, op: 'over', value: null } : field === 'account' ? { field, op: 'is', value: account } : field === 'direction' ? { field, op: 'is', value: 'in' } : { field: 'merchant', op: 'contains', value: '' }
const blankAction = (type: string): DraftAction => type === 'rename' ? { type, merchant: '' } : type === 'tag' ? { type, tag: '' } : type === 'exclude' ? { type } : { type: 'category', categoryId: null }

export function RuleEditor({ rule, onClose, onSaved }: { rule: Rule | null; onClose: () => void; onSaved: (changed: number) => void }) {
  const { byId } = useCategories()
  const accounts = useApi('listAccounts').data ?? []
  const save = useChange('saveRule')
  const [conditions, setConditions] = useState<Keyed<DraftCondition>[]>(() => (rule?.conditions ?? [blankCondition('merchant', '')]).map((c, key) => ({ ...c, key })))
  const [actions, setActions] = useState<Keyed<DraftAction>[]>(() => (rule?.actions ?? [blankAction('category')]).map((a, key) => ({ ...a, key })))
  const [nextKey, setNextKey] = useState(100)
  const add = (list: 'if' | 'then') => {
    setNextKey(nextKey + 1)
    if (list === 'if') setConditions([...conditions, { ...blankCondition(conditions.some((c) => c.field === 'merchant') ? 'amount' : 'merchant', ''), key: nextKey }])
    else setActions([...actions, { ...blankAction(['category', 'rename', 'tag', 'exclude'].find((t) => !actions.some((a) => a.type === t)) ?? 'tag'), key: nextKey }])
  }
  const putCondition = (key: number, next: DraftCondition) => setConditions(conditions.map((c) => c.key === key ? { ...next, key } : c))
  const putAction = (key: number, next: DraftAction) => setActions(actions.map((a) => a.key === key ? { ...next, key } : a))

  const whenDone = conditions.flatMap((c) => doneCondition(strip<DraftCondition>(c))), thenDone = actions.flatMap((a) => doneAction(strip<DraftAction>(a)))
  const complete = whenDone.length === conditions.length && thenDone.length === actions.length && conditions.length > 0 && actions.length > 0
  const draft: RuleDraft = { ...(rule ? { id: rule.id } : {}), conditions: whenDone, actions: thenDone }
  const looking = useDebounced(JSON.stringify(whenDone), 150)
  const preview = useApi('previewRule', { conditions: JSON.parse(looking) as RuleCondition[], actions: [] })
  const some = looking !== '[]'

  return (
    <Dialog shape="wide" title={rule ? 'Edit rule' : 'New rule'} onClose={onClose}>
      <form className="stack" style={{ gap: 18 }} onSubmit={(e) => { e.preventDefault(); if (complete) save.mutate([draft], { onSuccess: ({ changed }) => { onSaved(changed); onClose() } }) }}>
        <div className="stack" style={{ gap: 8 }}>
          <h3>If all of these are true</h3>
          {conditions.map((c) => (
            <div className="rule-line" key={c.key}>
              <select className="input" aria-label="What to check" value={c.field} onChange={(e) => putCondition(c.key, blankCondition(e.target.value, accounts[0]?.id ?? ''))}><option value="merchant">Name</option><option value="amount">Amount</option><option value="account">Account</option><option value="direction">Direction</option></select>
              {c.field === 'merchant' && <><select className="input" aria-label="How to compare" value={c.op} onChange={(e) => putCondition(c.key, { ...c, op: e.target.value === 'equals' ? 'equals' : 'contains' })}><option value="contains">contains</option><option value="equals">is exactly</option></select><input className="input" aria-label="Name to match" autoFocus={!rule} placeholder="Amazon" value={c.value} onChange={(e) => putCondition(c.key, { ...c, value: e.target.value })} /></>}
              {c.field === 'amount' && <><select className="input" aria-label="How to compare" value={c.op} onChange={(e) => putCondition(c.key, { ...c, op: e.target.value === 'under' ? 'under' : e.target.value === 'equals' ? 'equals' : 'over' })}><option value="over">is over</option><option value="under">is under</option><option value="equals">is exactly</option></select><NumberInput unit="cents" min={0} label="Amount to match" value={c.value} onChange={(value) => putCondition(c.key, { ...c, value })} /></>}
              {c.field === 'account' && <><span className="muted" style={{ paddingLeft: 11 }}>is</span><select className="input" aria-label="Account to match" value={c.value} onChange={(e) => putCondition(c.key, { ...c, value: e.target.value })}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></>}
              {c.field === 'direction' && <><span className="muted" style={{ paddingLeft: 11 }}>is</span><select className="input" aria-label="Direction to match" value={c.value} onChange={(e) => putCondition(c.key, { ...c, value: e.target.value === 'out' ? 'out' : 'in' })}><option value="in">Money in</option><option value="out">Money out</option></select></>}
              <Button icon look="quiet" aria-label="Remove this condition" disabled={conditions.length === 1} onClick={() => setConditions(conditions.filter((x) => x.key !== c.key))}><X size={15} /></Button>
            </div>
          ))}
          <div><button type="button" className="link" onClick={() => add('if')}>Add a condition</button></div>
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <h3>Then do this</h3>
          {actions.map((a) => (
            <div className="rule-line act" key={a.key}>
              <select className="input" aria-label="What to do" value={a.type} onChange={(e) => putAction(a.key, blankAction(e.target.value))}><option value="category">Set the category</option><option value="rename">Rename it</option><option value="tag">Add a tag</option><option value="exclude">Leave it out</option></select>
              {a.type === 'category' && <CategoryField value={a.categoryId} onPick={(c) => putAction(a.key, { type: 'category', categoryId: c.id })} />}
              {a.type === 'rename' && <input className="input" aria-label="New name" placeholder="New name" value={a.merchant} onChange={(e) => putAction(a.key, { type: 'rename', merchant: e.target.value })} />}
              {a.type === 'tag' && <input className="input" aria-label="Tag" placeholder="Tag" value={a.tag} onChange={(e) => putAction(a.key, { type: 'tag', tag: e.target.value })} />}
              {a.type === 'exclude' && <span className="muted">Budgets, cash flow and reports skip it.</span>}
              <Button icon look="quiet" aria-label="Remove this action" disabled={actions.length === 1} onClick={() => setActions(actions.filter((x) => x.key !== a.key))}><X size={15} /></Button>
            </div>
          ))}
          <div><button type="button" className="link" onClick={() => add('then')}>Add an action</button></div>
        </div>
        <div className="rule-preview" aria-live="polite">
          <div style={{ fontWeight: 600, marginBottom: 6 }}>{!some ? 'Matching transactions show up here' : preview.data ? (preview.data.matches ? `Matches ${count(preview.data.matches, 'transaction')} so far` : 'Nothing matches yet') : ''}</div>
          {some && preview.data?.sample.slice(0, 6).map((t) => <div className="hit small" key={t.id}><span className="muted num">{shortDate(t.date)}</span><span className="truncate">{t.merchant}</span><span className="truncate muted">{byId.get(t.categoryId)?.emoji} {byId.get(t.categoryId)?.name}</span><span className="num">{flowText(t.amount)}</span></div>)}
          {some && preview.data?.matches === 0 && <p className="small muted">You can still save it. It will apply to new transactions that match.</p>}
        </div>
        <ErrorNote error={save.error ?? (some ? preview.error : null)} />
        <div className="row spread wrap"><span className="small faint">Categories, names and tags you set by hand stay as they are.</span><div className="dialog-foot"><Button onClick={onClose}>Cancel</Button><Button type="submit" look="primary" disabled={!complete || save.isPending}>Save rule</Button></div></div>
      </form>
    </Dialog>
  )
}
