import { useState } from 'react'
import { Landmark, Plus, RefreshCw } from 'lucide-react'
import type { Account, AccountKind, Connection } from '@shared/types'
import { Button, Dialog, Empty, ErrorNote, Field, Legend, LineChart, Money, NumberInput, Page, Panel, Sparkline, Stat, Switch } from '@ui'
import { useApi, useChange } from '../data'
import { dollars, fullDate, money, moneyExact, percent, toIso } from '../format'
import { useNav } from '../nav'
import { ConnectBank } from './AccountsConnect'
import { Connections, SyncSummary } from './AccountsConnections'
import { overRange, useNetWorth } from './AccountsHistory'
import { count } from './TransactionHelpers'
import './Accounts.css'

const kinds: Record<AccountKind, { name: string; side: 'own' | 'owe'; subtypes: string[] }> = {
  cash: { name: 'Cash', side: 'own', subtypes: ['checking', 'savings', 'cash'] },
  investment: { name: 'Investments', side: 'own', subtypes: ['brokerage', '401k', 'ira', 'roth', 'hsa', 'crypto'] },
  property: { name: 'Property', side: 'own', subtypes: ['home', 'car', 'other property'] },
  other: { name: 'Other', side: 'own', subtypes: ['other'] },
  credit: { name: 'Credit cards', side: 'owe', subtypes: ['credit card'] },
  loan: { name: 'Loans', side: 'owe', subtypes: ['mortgage', 'student', 'auto', 'personal'] }
}
const kindOrder: AccountKind[] = ['cash', 'investment', 'property', 'other', 'credit', 'loan']
const total = (accounts: Account[]) => accounts.reduce((sum, a) => sum + a.balance, 0)
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

function Row({ account: a, onOpen }: { account: Account; onOpen: () => void }) {
  const where = [a.institution ?? 'Added by hand', a.mask && `ending ${a.mask}`].filter(Boolean).join(', ')
  return (
    <button type="button" className="acct-row" onClick={onOpen}>
      <span className="grow"><span className="truncate" style={{ display: 'block', fontWeight: 550 }}>{a.name}</span><span className="small faint truncate" style={{ display: 'block' }}>{where}</span></span>
      <Sparkline values={a.trend} color={kinds[a.kind].side === 'owe' ? 'var(--c4)' : 'var(--c1)'} />
      <span className="amount num">{moneyExact(a.balance)}</span>
    </button>
  )
}

function Side({ title, accounts, onOpen }: { title: string; accounts: Account[]; onOpen: (a: Account) => void }) {
  return (
    <div className="acct-side">
      <header><h2>{title}</h2><b className="num">{moneyExact(total(accounts))}</b></header>
      <Panel flush>
        {kindOrder.map((kind) => {
          const inKind = accounts.filter((a) => a.kind === kind)
          return inKind.length > 0 && (
            <div className="acct-group" key={kind}>
              <header><h3>{kinds[kind].name}</h3><span className="num">{moneyExact(total(inKind))}</span></header>
              {inKind.map((a) => <Row key={a.id} account={a} onOpen={() => onOpen(a)} />)}
            </div>
          )
        })}
      </Panel>
    </div>
  )
}

function AccountDetails({ account, onClose }: { account: Account; onClose: () => void }) {
  const { go } = useNav()
  const update = useChange('updateAccount')
  const setBalance = useChange('setManualBalance')
  const remove = useChange('deleteManualAccount')
  const owed = kinds[account.kind].side === 'owe'
  const [name, setName] = useState(account.name)
  const [balance, setDraft] = useState(owed ? -account.balance : account.balance)
  const [confirming, setConfirming] = useState(false)
  const manual = account.source.type === 'manual'
  const saving = update.isPending || setBalance.isPending
  const save = async () => {
    try {
      const signed = owed ? -balance : balance
      if (manual && signed !== account.balance) await setBalance.mutateAsync([{ id: account.id, balance: signed }])
      if (name.trim() && name.trim() !== account.name) await update.mutateAsync([{ id: account.id, name: name.trim() }])
      onClose()
    } catch { /* Shown below. */ }
  }
  if (confirming) {
    return (
      <Dialog title={`Delete ${account.name}?`} onClose={onClose}>
        <p>This deletes the account, its balance history and any transactions you added to it. This cannot be undone. Hide it instead if you want to keep the history.</p>
        <ErrorNote error={remove.error} />
        <div className="dialog-foot"><Button onClick={() => setConfirming(false)}>Keep it</Button><Button look="danger" disabled={remove.isPending} onClick={() => remove.mutate([account.id], { onSuccess: onClose })}>Delete account</Button></div>
      </Dialog>
    )
  }
  return (
    <Dialog title={account.name} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <div>
          <div style={{ fontSize: 28, fontWeight: 620, letterSpacing: '-.03em' }}>{moneyExact(account.balance)}</div>
          <div className="muted">{[account.officialName ?? sentence(account.subtype), account.institution, account.mask && `ending ${account.mask}`].filter(Boolean).join(', ')}</div>
          <div className="small faint">{[`Updated ${fullDate(toIso(new Date(account.updatedAt)))}`, account.available !== null && `${moneyExact(account.available)} available`, account.creditLimit !== null && `${money(account.creditLimit)} limit`].filter(Boolean).join('. ')}.</div>
        </div>
        <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {manual && <Field label={owed ? 'Amount you owe' : 'Balance'} hint="You added this account by hand, so keep this number up to date yourself."><NumberInput unit="cents" value={balance} onChange={setDraft} /></Field>}
        <label className="row spread"><span>Hide this account<span className="small faint" style={{ display: 'block' }}>Its balance and spending stop counting in every total.</span></span><Switch label="Hide this account" checked={account.hidden} onChange={(hidden) => update.mutate([{ id: account.id, hidden }])} /></label>
        <ErrorNote error={update.error ?? setBalance.error} />
        <div className="row"><button type="button" className="link" onClick={() => { onClose(); go('transactions', { accountId: account.id }) }}>See its transactions</button>{account.kind === 'investment' && <button type="button" className="link" onClick={() => { onClose(); go('investments') }}>See its holdings</button>}</div>
        <div className="dialog-foot">
          {manual && <Button look="danger" style={{ marginRight: 'auto' }} onClick={() => setConfirming(true)}>Delete</Button>}
          <Button onClick={onClose}>Cancel</Button><Button type="submit" look="primary" disabled={saving || !name.trim()}>Save changes</Button>
        </div>
      </form>
    </Dialog>
  )
}

function AddAccount({ onClose }: { onClose: () => void }) {
  const add = useChange('addManualAccount')
  const [name, setName] = useState('')
  const [kind, setKind] = useState<AccountKind>('cash')
  const [subtype, setSubtype] = useState('checking')
  const [balance, setBalance] = useState<number | null>(null)
  const owed = kinds[kind].side === 'owe'
  const ready = name.trim() && balance !== null
  return (
    <Dialog title="Add an account by hand" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (ready) add.mutate([{ name: name.trim(), kind, subtype, balance: owed ? -Math.abs(balance) : balance }], { onSuccess: onClose }) }}>
        <p className="muted">For things no bank reports, such as a house, a car or cash at home. You update its balance yourself.</p>
        <Field label="Name"><input className="input" autoFocus value={name} placeholder="Honda Civic" onChange={(e) => setName(e.target.value)} /></Field>
        <div className="form-2">
          <Field label="Kind"><select className="input" value={kind} onChange={(e) => { const next = kindOrder.find((k) => k === e.target.value) ?? 'cash'; setKind(next); setSubtype(kinds[next].subtypes[0] ?? '') }}>{kindOrder.map((k) => <option key={k} value={k}>{kinds[k].name}</option>)}</select></Field>
          <Field label="Type"><select className="input" value={subtype} onChange={(e) => setSubtype(e.target.value)}>{kinds[kind].subtypes.map((s) => <option key={s} value={s}>{s === '401k' ? '401(k)' : s === 'ira' ? 'IRA' : s === 'roth' ? 'Roth IRA' : s === 'hsa' ? 'HSA' : sentence(s)}</option>)}</select></Field>
        </div>
        <Field label={owed ? 'Amount you owe' : 'Balance today'}><NumberInput unit="cents" value={balance} onChange={setBalance} /></Field>
        <ErrorNote error={add.error} />
        <div className="dialog-foot"><Button onClick={onClose}>Cancel</Button><Button type="submit" look="primary" disabled={!ready || add.isPending}>Add account</Button></div>
      </form>
    </Dialog>
  )
}

/** The dialogs sit beside the page, not in it, so connecting a first bank does not close the dialog that reports it. */
export function Accounts() {
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  return (
    <>
      <AccountsPage onOpen={setDialog} />
      {dialog !== null && dialog !== 'add' && <ConnectBank again={dialog === 'connect' ? undefined : dialog.again} onClose={() => setDialog(null)} />}
      {dialog === 'add' && <AddAccount onClose={() => setDialog(null)} />}
    </>
  )
}

type OpenDialog = 'connect' | 'add' | { again: Connection }

function AccountsPage({ onOpen: setDialog }: { onOpen: (dialog: OpenDialog) => void }) {
  const accounts = useApi('listAccounts')
  const connections = useApi('listConnections')
  const worth = useNetWorth('1Y')
  const sync = useChange('sync')
  const [openId, setOpenId] = useState<string | null>(null)
  const error = accounts.error ?? connections.error ?? worth.error
  if (!accounts.data || !connections.data || !worth.ready) return <Page title="Accounts"><ErrorNote error={error} /></Page>

  if (!accounts.data.length) {
    return (
      <Page title="Accounts">
        <Panel><Empty title="No accounts yet" action={<div className="row"><Button look="primary" onClick={() => setDialog('connect')}><Landmark size={16} />Connect a bank</Button><Button onClick={() => setDialog('add')}>Add one by hand</Button></div>}>Connect a bank to bring in balances and transactions, or add an account by hand and keep its balance up to date yourself.</Empty></Panel>
        <ErrorNote error={error} />
      </Page>
    )
  }
  const shown = accounts.data.filter((a) => !a.hidden), hidden = accounts.data.filter((a) => a.hidden)
  const own = shown.filter((a) => kinds[a.kind].side === 'own'), owe = shown.filter((a) => kinds[a.kind].side === 'owe')
  const open = accounts.data.find((a) => a.id === openId)
  const troubled = connections.data.filter((c) => c.status.type !== 'ok').length

  return (
    <Page title="Accounts" actions={<>
      {connections.data.length > 0 && <Button disabled={sync.isPending} onClick={() => sync.mutate([])}><RefreshCw size={16} />{sync.isPending ? 'Syncing' : 'Sync'}</Button>}
      <Button onClick={() => setDialog('add')}><Plus size={16} />Add by hand</Button>
      <Button look="primary" onClick={() => setDialog('connect')}><Landmark size={16} />Connect a bank</Button>
    </>}>
      <ErrorNote error={error ?? sync.error} />
      {sync.data && <SyncSummary report={sync.data} />}
      <Panel>
        <div className="worth-figures">
          <Stat label="Net worth" value={money(total(shown))} />
          <Stat label="Assets" value={money(total(own))} />
          <Stat label="Debts" value={money(total(owe))} />
          <div>{worth.control}</div>
        </div>
        {worth.points.length > 1
          ? <LineChart ariaLabel={`Net worth, assets and debts ${overRange[worth.range]}`} labels={worth.labels} height={250} fromZero tipTitle={worth.titles} tipFormat={dollars}
              series={[
                { name: 'Net worth', color: 'var(--c1)', fill: true, values: worth.points.map((p) => p.net / 100) },
                { name: 'Assets', color: 'var(--c5)', values: worth.points.map((p) => p.assets / 100) },
                { name: 'Debts', color: 'var(--c4)', values: worth.points.map((p) => p.debts / 100) }
              ]} />
          : <p className="muted">The chart starts once there are balances from two days.</p>}
        <div className="row wrap spread" style={{ marginTop: 10 }}>
          <Legend items={[{ name: 'Net worth', color: 'var(--c1)', line: true }, { name: 'Assets', color: 'var(--c5)', line: true }, { name: 'Debts', color: 'var(--c4)', line: true }]} />
          <span className="muted">Net worth changed <Money cents={worth.change} color="change" exact={false} sign /> {worth.changeShare !== null && `(${percent(worth.changeShare)}) `}{overRange[worth.range]}.</span>
        </div>
      </Panel>
      <div className="cols">
        <div className="w6">{own.length > 0 ? <Side title="What you own" accounts={own} onOpen={(a) => setOpenId(a.id)} /> : <Panel><p className="muted">No cash, investments or property yet.</p></Panel>}</div>
        <div className="w6 stack" style={{ gap: 20 }}>
          {owe.length > 0 && <Side title="What you owe" accounts={owe} onOpen={(a) => setOpenId(a.id)} />}
          {connections.data.length > 0 && <Panel title="Connected banks" actions={troubled > 0 && <span className="tag warn">{count(troubled, 'needs attention', 'need attention')}</span>}><Connections onReconnect={(again) => setDialog({ again })} /></Panel>}
        </div>
      </div>
      {hidden.length > 0 && <details className="quiet"><summary>{count(hidden.length, 'hidden account')}</summary><Panel flush><div style={{ paddingTop: 6 }}>{hidden.map((a) => <Row key={a.id} account={a} onOpen={() => setOpenId(a.id)} />)}</div></Panel></details>}
      {open && <AccountDetails account={open} onClose={() => setOpenId(null)} />}
    </Page>
  )
}
