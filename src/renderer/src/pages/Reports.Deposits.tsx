import { useState } from 'react'
import type { IsoDate, Transaction } from '@shared/types'
import { Button, Dialog, ErrorNote } from '@ui'
import { useApi, useChange } from '../data'
import { fullDate } from '../format'
import { AlwaysOffer } from './TransactionDrawer'
import { count, flowText } from './TransactionHelpers'

const choices = [{ categoryId: 'other-income', label: 'Income' }, { categoryId: 'transfer', label: 'Transfer' }] as const
type Choice = (typeof choices)[number]['categoryId']

/** Says how many deposits may be income, and opens the list where the owner decides. */
export function DepositReview({ from, to }: { from: IsoDate; to: IsoDate }) {
  const waiting = useApi('listDeposits', { from, to }).data ?? []
  const [open, setOpen] = useState(false)
  return (
    <>
      {waiting.length > 0 && <div className="notice row spread wrap"><span>{waiting.length === 1 ? '1 deposit in these dates is' : `${count(waiting.length, 'deposit')} in these dates are`} counted as {waiting.length === 1 ? 'a transfer' : 'transfers'}, not income.</span><button type="button" className="link" onClick={() => setOpen(true)}>Review {waiting.length === 1 ? 'it' : 'them'}</button></div>}
      {open && <DepositList from={from} to={to} start={waiting} onClose={() => setOpen(false)} />}
    </>
  )
}

/** The list stays as it was opened, so a decided row can still be changed or made into a rule. */
function DepositList({ from, to, start, onClose }: { from: IsoDate; to: IsoDate; start: Transaction[]; onClose: () => void }) {
  const live = useApi('listDeposits', { from, to })
  const update = useChange('updateTransactions')
  const [rows] = useState(start)
  const [decided, setDecided] = useState<Record<string, Choice>>({})
  const waiting = new Set(live.data?.map((t) => t.id))
  const left = rows.filter((t) => !decided[t.id] && waiting.has(t.id))
  const decide = (chosen: Transaction[], categoryId: Choice) => update.mutate([{ ids: chosen.map((t) => t.id), patch: { categoryId } }], {
    onSuccess: () => setDecided((all) => ({ ...all, ...Object.fromEntries(chosen.map((t) => [t.id, categoryId])) }))
  })
  return (
    <Dialog shape="wide" title="Deposits counted as transfers" onClose={onClose}>
      <p className="muted">Plaid calls these transfers, and no matching money left another of your accounts. Say which ones are income. Nothing changes until you choose.</p>
      <div className="an-deposits">
        {rows.map((t) => {
          const choice = decided[t.id]
          return (
            <div key={t.id} className="an-deposit">
              <div className="grow"><div className="truncate"><b>{t.merchant}</b></div><div className="small muted truncate">{fullDate(t.date)}, {t.accountName}</div><div className="small muted truncate">Plaid said: {t.bank?.label ?? 'nothing'}</div></div>
              <b className="num gain">{flowText(t.amount)}</b>
              {choice || waiting.has(t.id)
                ? <div className="seg" role="group" aria-label={`Count ${t.merchant} as`}>{choices.map((c) => <button key={c.categoryId} type="button" aria-pressed={choice === c.categoryId} disabled={update.isPending} onClick={() => decide([t], c.categoryId)}>{c.label}</button>)}</div>
                : <span className="muted small">Set by your rule</span>}
              {choice && <div className="an-deposit-more"><AlwaysOffer key={choice} moneyIn merchant={t.merchant} action={{ type: 'category', categoryId: choice }} /></div>}
            </div>
          )
        })}
      </div>
      <ErrorNote error={update.error ?? live.error} />
      <div className="row spread wrap">
        <span className="small muted">Income goes under Other income. Open the transaction to pick another category.</span>
        <div className="dialog-foot">{left.length > 1 && <Button disabled={update.isPending} onClick={() => decide(left, 'transfer')}>The other {left.length} are transfers</Button>}<Button look="primary" onClick={onClose}>Done</Button></div>
      </div>
    </Dialog>
  )
}
