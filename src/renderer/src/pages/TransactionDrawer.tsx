import { useEffect, useRef, useState } from 'react'
import { Check, Plus, Split, X } from 'lucide-react'
import { APP_NAME } from '@shared/brand'
import type { Cadence, Category, Rule, RuleAction, RuleCondition, Transaction } from '@shared/types'
import { Button, Dialog, ErrorNote, Field, NumberInput, Switch } from '@ui'
import { useApi, useChange } from '../data'
import { fullDate, moneyExact, today } from '../format'
import { useNav } from '../nav'
import { CategoryField, useCategories } from './CategoryPicker'
import { cadenceList, cadences } from './RecurringDates'
import { count, flowText } from './TransactionHelpers'
import './Transactions.css'

/** A rule for exactly this merchant, or the one that gave it this name. Conditions see the bank's name, so a second rule on the new name would match nothing. */
const isAbout = (rule: Rule, merchant: string) => {
  const [only, ...rest] = rule.conditions
  return rule.actions.some((a) => a.type === 'rename' && a.merchant === merchant)
    || (!rest.length && only?.field === 'merchant' && only.op === 'equals' && only.value.toLowerCase() === merchant.toLowerCase())
}

const isMoneyIn: RuleCondition = { field: 'direction', op: 'is', value: 'in' }

/** Offers to turn a change into a rule, then says what the rule did. A second rule for the same merchant updates the first. `moneyIn` keeps it to deposits. */
export function AlwaysOffer({ merchant, action, moneyIn }: { merchant: string; action: Extract<RuleAction, { type: 'category' | 'rename' }>; moneyIn?: boolean }) {
  const { go } = useNav()
  const rules = useApi('listRules')
  const save = useChange('saveRule')
  if (save.data) {
    return <div className="offer done" role="status"><Check size={16} /><span>Rule saved. It changed {count(save.data.changed, 'past transaction')}. <button type="button" className="link" onClick={() => go('rules')}>See your rules</button></span></div>
  }
  const make = () => {
    const about = rules.data?.find((r) => isAbout(r, merchant))
    const conditions: RuleCondition[] = [...(about?.conditions ?? [{ field: 'merchant' as const, op: 'equals' as const, value: merchant }]), ...(moneyIn ? [isMoneyIn] : [])]
    const existing = moneyIn ? rules.data?.find((r) => JSON.stringify(r.conditions) === JSON.stringify(conditions)) : about
    save.mutate([{
      ...(existing ? { id: existing.id } : {}),
      conditions,
      actions: [...(existing?.actions.filter((a) => a.type !== action.type) ?? []), action]
    }])
  }
  return (
    <>
      <div className="offer"><button type="button" className="link" disabled={save.isPending || !rules.data} onClick={make}>Always do this for {moneyIn && 'deposits from '}{merchant}</button></div>
      <ErrorNote error={save.error} />
    </>
  )
}

/** Saves when the owner leaves the field, presses Enter, or closes the drawer mid-edit. */
function SavingText({ value, onSave, label, multiline, placeholder }: { value: string; onSave: (value: string) => void; label: string; multiline?: boolean; placeholder?: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  const latest = useRef({ draft, value, onSave })
  latest.current = { draft, value, onSave }
  const commit = () => {
    const { draft, value, onSave } = latest.current
    const next = draft?.trim()
    if (next !== undefined && next !== value && (next || multiline)) onSave(next)
    latest.current.draft = null
  }
  useEffect(() => commit, [])
  const shared = { className: 'input', 'aria-label': label, placeholder, value: draft ?? value, onBlur: () => { commit(); setDraft(null) } }
  return multiline
    ? <textarea {...shared} rows={2} onChange={(e) => setDraft(e.target.value)} />
    : <input {...shared} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

function Tags({ tags, onChange }: { tags: string[]; onChange: (tags: string[]) => void }) {
  const [text, setText] = useState('')
  const add = () => { const tag = text.trim(); setText(''); if (tag && !tags.includes(tag)) onChange([...tags, tag]) }
  return (
    <div className="tags-edit">
      {tags.map((t) => <span key={t} className="tag">{t}<button type="button" aria-label={`Remove tag ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))}><X size={12} /></button></span>)}
      <input value={text} aria-label="Add a tag" placeholder={tags.length ? 'Add another' : 'Add a tag'} onChange={(e) => setText(e.target.value)} onBlur={add}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add() }
          if (e.key === 'Backspace' && !text && tags.length) onChange(tags.slice(0, -1))
        }} />
    </div>
  )
}

interface Part { key: number; amount: number; categoryId: string | null }

function SplitEditor({ id, total, initial, onCancel, onSaved }: { id: string; total: number; initial: Omit<Part, 'key'>[]; onCancel: () => void; onSaved: () => void }) {
  const save = useChange('splitTransaction')
  const nextKey = useRef(initial.length)
  const [parts, setParts] = useState<Part[]>(() => initial.map((p, key) => ({ ...p, key })))
  const size = Math.abs(total)
  const left = size - parts.reduce((sum, p) => sum + p.amount, 0)
  const ready = left === 0 && parts.length > 1 && parts.every((p) => p.amount > 0 && p.categoryId)
  const setAmount = (index: number, amount: number) => setParts((all) => all.map((p, i) => i === index ? { ...p, amount } : all.length === 2 && amount <= size ? { ...p, amount: size - amount } : p))
  const submit = () => save.mutate([{ id, parts: parts.map((p) => ({ amount: Math.sign(total) * p.amount, categoryId: p.categoryId ?? '' })) }], { onSuccess: onSaved })
  return (
    <div className="split">
      {parts.map((p, i) => (
        <div className="split-part" key={p.key}>
          <CategoryField value={p.categoryId} label={`Part ${i + 1} category`} onPick={(c) => setParts((all) => all.map((x) => x.key === p.key ? { ...x, categoryId: c.id } : x))} />
          <NumberInput unit="cents" min={0} label={`Part ${i + 1} amount`} value={p.amount} onChange={(v) => setAmount(i, v)} />
          <Button icon look="quiet" aria-label={`Remove part ${i + 1}`} disabled={parts.length < 3} onClick={() => setParts((all) => all.filter((x) => x.key !== p.key))}><X size={15} /></Button>
        </div>
      ))}
      <div className="row spread small">
        <button type="button" className="link" onClick={() => setParts((all) => [...all, { key: nextKey.current++, amount: Math.max(0, left), categoryId: null }])}>Add a part</button>
        <span className={left ? 'loss' : 'muted'} role="status">{left > 0 ? `${moneyExact(left)} left to assign` : left < 0 ? `${moneyExact(-left)} too much` : `Adds up to ${moneyExact(size)}`}</span>
      </div>
      <ErrorNote error={save.error} />
      <div className="dialog-foot"><Button onClick={onCancel}>Cancel</Button><Button look="primary" disabled={!ready || save.isPending} onClick={submit}>Save split</Button></div>
    </div>
  )
}

const clues = {
  plaid: 'Plaid\'s label decided it. Change it if it is wrong.',
  name: `Plaid was not sure, so ${APP_NAME} guessed from the name. Change it if it is wrong.`,
  none: `Neither Plaid nor the name gave a clue, so ${APP_NAME} used its default. Change it if you know better.`
}
const reason = (t: Transaction) =>
  t.categorySource === 'user' ? 'You chose this category. A refresh will not change it.' : t.categorySource === 'rule' ? 'One of your rules set this category.' : clues[t.bank?.clue ?? 'none']

export function TransactionDrawer({ transaction, onClose }: { transaction: Transaction; onClose: () => void }) {
  const { go } = useNav()
  const { byId } = useCategories()
  const update = useChange('updateTransactions')
  const undoSplit = useChange('splitTransaction')
  const remove = useChange('deleteTransaction')
  const repeat = useChange('addRecurring')
  const [deleting, setDeleting] = useState(false)
  const sameDay = useApi('listTransactions', { accountIds: [transaction.accountId], from: transaction.date, to: transaction.date })
  const t = sameDay.data?.rows.find((r) => r.id === transaction.id) ?? transaction
  const siblings = t.splitParentId ? sameDay.data?.rows.filter((r) => r.splitParentId === t.splitParentId) ?? [] : []
  const [splitting, setSplitting] = useState(false)
  const [offer, setOffer] = useState<{ merchant: string; action: Extract<RuleAction, { type: 'category' | 'rename' }> } | null>(null)
  const change = (patch: Parameters<typeof update.mutate>[0][0]['patch']) => update.mutate([{ ids: [t.id], patch }])
  const pickCategory = (c: Category) => {
    if (c.id === t.categoryId) return
    change({ categoryId: c.id })
    setOffer({ merchant: t.merchant, action: { type: 'category', categoryId: c.id } })
  }
  const rename = (merchant: string) => {
    change({ merchant })
    setOffer({ merchant: t.merchant, action: { type: 'rename', merchant } })
  }
  const offerFor = (type: 'category' | 'rename') => offer?.action.type === type && <AlwaysOffer key={JSON.stringify(offer)} merchant={offer.merchant} action={offer.action} />
  const splitId = t.splitParentId ?? t.id
  const splitTotal = siblings.length ? siblings.reduce((sum, s) => sum + s.amount, 0) : t.amount

  return (
    <Dialog shape="drawer" title={t.merchant} onClose={onClose}>
      <div>
        <div className={`drawer-amount ${t.amount > 0 ? 'gain' : ''}`}>{flowText(t.amount)}</div>
        <div className="muted">{fullDate(t.date)} from {t.accountName}{t.pending && <span className="tag" style={{ marginLeft: 8 }}>Pending</span>}</div>
      </div>
      <Button look={t.reviewed ? 'plain' : 'primary'} onClick={() => change({ reviewed: !t.reviewed })}>{t.reviewed ? <><Check size={16} />Reviewed</> : 'Mark reviewed'}</Button>
      <ErrorNote error={update.error ?? sameDay.error} />

      {splitting
        ? <div className="field"><span className="label">Split {moneyExact(Math.abs(splitTotal))}</span>
            <SplitEditor id={splitId} total={splitTotal} onCancel={() => setSplitting(false)} onSaved={onClose}
              initial={siblings.length ? siblings.map((s) => ({ amount: Math.abs(s.amount), categoryId: s.categoryId })) : [{ amount: Math.abs(t.amount), categoryId: t.categoryId }, { amount: 0, categoryId: null }]} />
          </div>
        : <div className="field">
            <span className="label">Category</span>
            <CategoryField value={t.categoryId} onPick={pickCategory} />
            {offerFor('category')}
            {siblings.length > 0
              ? <div className="split-of small">
                  <div className="muted">One part of a {moneyExact(Math.abs(splitTotal))} charge, split into</div>
                  {siblings.map((s) => <div className="row spread" key={s.id}><span>{byId.get(s.categoryId)?.emoji} {byId.get(s.categoryId)?.name}</span><span className="num">{moneyExact(Math.abs(s.amount))}</span></div>)}
                  <div className="row"><button type="button" className="link" onClick={() => setSplitting(true)}>Change the split</button><button type="button" className="link" onClick={() => undoSplit.mutate([{ id: splitId, parts: [] }], { onSuccess: onClose })}>Undo the split</button></div>
                  <ErrorNote error={undoSplit.error} />
                </div>
              : <div><Button size="sm" look="quiet" onClick={() => setSplitting(true)}><Split size={14} />Split into parts</Button></div>}
          </div>}

      <div className="field"><span className="label">Name</span><SavingText key={t.merchant} label="Name" value={t.merchant} onSave={rename} />{offerFor('rename')}</div>
      <div className="field"><span className="label">Notes</span><SavingText label="Notes" value={t.notes} multiline placeholder="Anything worth remembering" onSave={(notes) => change({ notes })} /></div>
      <div className="field"><span className="label">Tags</span><Tags tags={t.tags} onChange={(tags) => change({ tags })} /></div>
      <label className="row spread"><span>Leave out of budgets and reports</span><Switch label="Leave out of budgets and reports" checked={t.excluded} onChange={(excluded) => change({ excluded })} /></label>

      <dl className="tx-facts">
        <dt>From the bank</dt><dd>{t.originalName}</dd>
        {t.bank && <><dt>Plaid said</dt><dd>{t.bank.label ?? 'Nothing about the category'}</dd></>}
        <dt>Why this category</dt><dd>{reason(t)}</dd>
      </dl>
      <div className="row wrap" style={{ gap: '6px 18px' }}>
        <button type="button" className="link" onClick={() => { onClose(); go('transactions', { merchant: JSON.stringify([t.merchant]) }) }}>All from {t.merchant}</button>
        {t.recurringId && <button type="button" className="link" onClick={() => { onClose(); go('transactions', { recurringId: t.recurringId ?? '' }) }}>All charges in this series</button>}
        {t.manual && !deleting && <button type="button" className="link" onClick={() => setDeleting(true)}>Delete</button>}
      </div>
      {!t.recurringId && (
        <Field label="Does this repeat?">
          <select className="input" value="" disabled={repeat.isPending} onChange={(e) => repeat.mutate([{ transactionId: t.id, cadence: e.target.value as Cadence }])}>
            <option value="" disabled>No, or not found yet</option>
            {cadenceList.map((c) => <option key={c} value={c}>{cadences[c].name}</option>)}
          </select>
        </Field>
      )}
      <ErrorNote error={remove.error ?? repeat.error} />
      {deleting && <div className="notice"><p>Delete this transaction? You added it by hand, and it cannot be brought back.</p><div className="row" style={{ marginTop: 8 }}><Button size="sm" look="danger" disabled={remove.isPending} onClick={() => remove.mutate([t.id], { onSuccess: onClose })}>Delete it</Button><Button size="sm" onClick={() => setDeleting(false)}>Keep it</Button></div></div>}
    </Dialog>
  )
}

export function AddTransaction({ onClose, date }: { onClose: () => void; date: string }) {
  const { go } = useNav()
  const accounts = useApi('listAccounts')
  const add = useChange('addTransaction')
  const [draft, setDraft] = useState({ merchant: '', amount: null as number | null, date, accountId: '', categoryId: null as string | null, moneyIn: false })
  const accountId = draft.accountId || accounts.data?.find((a) => !a.hidden)?.id || ''
  const ready = draft.merchant.trim() && draft.amount && draft.categoryId && accountId && draft.date
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }))
  if (accounts.data && !accounts.data.some((a) => !a.hidden)) {
    return (
      <Dialog title="Add an account first" onClose={onClose}>
        <p>Every transaction belongs to an account. Connect a bank or add an account by hand, then come back.</p>
        <div className="dialog-foot"><Button onClick={onClose}>Cancel</Button><Button look="primary" onClick={() => { onClose(); go('accounts') }}>Go to accounts</Button></div>
      </Dialog>
    )
  }
  return (
    <Dialog title="Add a transaction" onClose={onClose}>
      <form className="stack" onSubmit={(e) => {
        e.preventDefault()
        if (!ready || !draft.amount || !draft.categoryId) return
        add.mutate([{ accountId, date: draft.date, merchant: draft.merchant.trim(), amount: draft.moneyIn ? draft.amount : -draft.amount, categoryId: draft.categoryId }], { onSuccess: onClose })
      }}>
        <Field label="Name"><input className="input" autoFocus value={draft.merchant} onChange={(e) => set({ merchant: e.target.value })} placeholder="Farmers market" /></Field>
        <div className="form-2">
          <Field label="Amount"><NumberInput unit="cents" min={0} value={draft.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Direction"><select className="input" value={draft.moneyIn ? 'in' : 'out'} onChange={(e) => set({ moneyIn: e.target.value === 'in' })}><option value="out">Money out</option><option value="in">Money in</option></select></Field>
          <Field label="Date"><input className="input" type="date" max={today()} value={draft.date} onChange={(e) => set({ date: e.target.value })} /></Field>
          <Field label="Account"><select className="input" value={accountId} onChange={(e) => set({ accountId: e.target.value })}>{accounts.data?.filter((a) => !a.hidden).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        </div>
        <div className="field"><span className="label">Category</span><CategoryField value={draft.categoryId} onPick={(c) => set({ categoryId: c.id })} /></div>
        <ErrorNote error={add.error ?? accounts.error} />
        <div className="dialog-foot"><Button onClick={onClose}>Cancel</Button><Button type="submit" look="primary" disabled={!ready || add.isPending}><Plus size={16} />Add transaction</Button></div>
      </form>
    </Dialog>
  )
}
