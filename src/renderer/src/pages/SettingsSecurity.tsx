import { useState, type FormEvent } from 'react'
import { APP_NAME } from '@shared/brand'
import type { Profile } from '@shared/types'
import { Button, Dialog, ErrorNote, Field } from '@ui'
import { useApi, useChange } from '../data'

type Open = 'set' | 'change' | 'remove' | 'backup' | 'restore' | 'delete' | null
const LEAST = 10

export function SecuritySections({ profile }: { profile: Profile }) {
  const security = useApi('getSecurity').data
  const lock = useChange('lock')
  const [open, setOpen] = useState<Open>(null)
  const [done, setDone] = useState<string | null>(null)
  const show = (next: Open) => { setDone(null); setOpen(next) }
  const close = (message?: string) => { setOpen(null); if (message) setDone(message) }
  const own = profile === 'live'
  return (
    <>
      <section className="set">
        <div><h2>Password</h2><p>Asked for when {APP_NAME} opens, when Windows locks, and after ten minutes away.</p></div>
        <div>
          {security?.hasPassword
            ? <div className="row wrap"><Button disabled={lock.isPending} onClick={() => lock.mutate([])}>Lock now</Button><Button onClick={() => show('change')}>Change password</Button><Button onClick={() => show('remove')}>Remove password</Button></div>
            : <div className="row"><Button onClick={() => show('set')}>Set a password</Button></div>}
          <ErrorNote error={lock.error} />
        </div>
      </section>
      <section className="set">
        <div><h2>Backup</h2><p>One encrypted file with your accounts, history, budgets, plan and bank connections. Plaid keys are not in it. Keep it somewhere other than this computer.</p></div>
        <div>
          <div className="row wrap"><Button disabled={!own} onClick={() => show('backup')}>Save a backup</Button><Button disabled={!own} onClick={() => show('restore')}>Restore a backup</Button></div>
          {!own && <p className="muted">Switch to My data to use backups.</p>}
        </div>
      </section>
      <section className="set">
        <div><h2>Privacy</h2></div>
        <div className="privacy">
          <p>Your data stays on this computer, encrypted with your Windows account. {APP_NAME} has no server, no ads and no tracking.</p>
          <p>The only company it talks to is Plaid, which connects to your banks and handles what you type on its sign-in page. {APP_NAME} never sees your bank password. Plaid keeps data under its own privacy policy.</p>
          <div className="row"><a className="link" href="https://plaid.com/legal/#consumers" target="_blank" rel="noreferrer">Plaid's privacy policy</a><a className="link" href="https://my.plaid.com" target="_blank" rel="noreferrer">See and end your Plaid connections</a></div>
        </div>
      </section>
      <section className="set">
        <div><h2>Delete everything</h2><p>Disconnects your banks and erases all data on this computer, Plaid keys included. Backups you saved elsewhere stay.</p></div>
        <div><div className="row"><Button look="danger" onClick={() => show('delete')}>Delete everything</Button></div></div>
      </section>
      {done && <p className="notice" role="status">{done}</p>}
      {(open === 'set' || open === 'change' || open === 'remove') && <PasswordDialog mode={open} onClose={close} />}
      {(open === 'backup' || open === 'restore') && <BackupDialog mode={open} onClose={close} />}
      {open === 'delete' && <DeleteDialog onClose={close} />}
    </>
  )
}

function Secret({ label, hint, value, onChange, first }: { label: string; hint?: string; value: string; onChange: (value: string) => void; first?: boolean }) {
  return <Field label={label} hint={hint}><input className="input" type="password" autoComplete="off" autoFocus={first} value={value} onChange={(e) => onChange(e.target.value)} /></Field>
}
const problem = (next: string, again: string) => next.length > 0 && next.length < LEAST ? `Use at least ${LEAST} characters.` : again.length > 0 && again !== next ? 'The two do not match.' : null

function PasswordDialog({ mode, onClose }: { mode: 'set' | 'change' | 'remove'; onClose: (message?: string) => void }) {
  const save = useChange('setPassword')
  const [current, setCurrent] = useState(''), [next, setNext] = useState(''), [again, setAgain] = useState('')
  const wrong = mode === 'remove' ? null : problem(next, again)
  const ready = (mode === 'set' || current) && (mode === 'remove' || (next.length >= LEAST && next === again))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (ready && !save.isPending) save.mutate([{ current: mode === 'set' ? null : current, next: mode === 'remove' ? null : next }], { onSuccess: () => onClose(mode === 'remove' ? 'The password is gone.' : 'The password is set.') })
  }
  return (
    <Dialog title={mode === 'set' ? 'Set a password' : mode === 'change' ? 'Change password' : 'Remove password'} onClose={() => onClose()}>
      <form className="stack" onSubmit={submit}>
        {mode !== 'set' && <Secret first label="Current password" value={current} onChange={setCurrent} />}
        {mode !== 'remove' && <><Secret first={mode === 'set'} label="New password" hint={`${LEAST} characters or more. A few random words work well.`} value={next} onChange={setNext} /><Secret label="Type it again" value={again} onChange={setAgain} />
          <p className="notice">Nobody can recover a forgotten password. Save a backup too, with a password you will remember.</p></>}
        {wrong && <p className="small loss">{wrong}</p>}
        <ErrorNote error={save.error} />
        <div className="row"><Button type="submit" look="primary" disabled={!ready || save.isPending}>{mode === 'remove' ? 'Remove password' : 'Save password'}</Button></div>
      </form>
    </Dialog>
  )
}

function BackupDialog({ mode, onClose }: { mode: 'backup' | 'restore'; onClose: (message?: string) => void }) {
  const make = useChange('createBackup'), restore = useChange('restoreBackup')
  const [password, setPassword] = useState(''), [again, setAgain] = useState('')
  const making = mode === 'backup', busy = make.isPending || restore.isPending
  const wrong = making ? problem(password, again) : null
  const ready = making ? password.length >= LEAST && password === again : password.length > 0
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!ready || busy) return
    if (making) make.mutate([{ password }], { onSuccess: (r) => { if (r.type === 'saved') onClose(`Saved to ${r.path}`) } })
    else restore.mutate([{ password }], { onSuccess: (r) => { if (r.type === 'restored') onClose('Your backup is restored.') } })
  }
  return (
    <Dialog title={making ? 'Save a backup' : 'Restore a backup'} onClose={() => onClose()}>
      <form className="stack" onSubmit={submit}>
        <p className="muted">{making ? 'The file only opens with this password. It holds your bank connections, so treat it like a key.' : 'This replaces everything in My data with what is in the backup.'}</p>
        <Secret first label={making ? 'Password for this file' : 'The password of the backup'} hint={making ? `${LEAST} characters or more. Nobody can recover it.` : undefined} value={password} onChange={setPassword} />
        {making && <Secret label="Type it again" value={again} onChange={setAgain} />}
        {wrong && <p className="small loss">{wrong}</p>}
        <ErrorNote error={make.error ?? restore.error} />
        <div className="row"><Button type="submit" look="primary" disabled={!ready || busy}>{making ? 'Choose where to save it' : 'Choose the file'}</Button></div>
      </form>
    </Dialog>
  )
}

function DeleteDialog({ onClose }: { onClose: (message?: string) => void }) {
  const remove = useChange('deleteEverything')
  const [typed, setTyped] = useState('')
  const left = remove.data?.type === 'still connected' ? remove.data.banks : null
  const run = (anyway: boolean) => remove.mutate([{ anyway }], { onSuccess: (r) => { if (r.type === 'deleted') { localStorage.clear(); onClose('Everything is deleted.') } } })
  return (
    <Dialog title="Delete everything" onClose={() => onClose()}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (typed === 'DELETE' && !remove.isPending) run(left !== null) }}>
        <p>This erases your accounts, transactions, budgets, goals, life plan and Plaid keys. It cannot be undone, and Plaid does not give back the connections you used.</p>
        {left && <p className="notice bad" role="alert">Plaid did not disconnect {left.join(', ')}. You can close this and try again later, or delete anyway and end those connections at my.plaid.com.</p>}
        <Field label="Type DELETE to confirm"><input className="input" autoFocus autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
        <ErrorNote error={remove.error} />
        <div className="row"><Button type="submit" look="danger" disabled={typed !== 'DELETE' || remove.isPending}>{remove.isPending ? 'Deleting' : left ? 'Delete anyway' : 'Delete everything'}</Button></div>
      </form>
    </Dialog>
  )
}
