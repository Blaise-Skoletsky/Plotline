import { useState, type FormEvent, type ReactNode } from 'react'
import { APP_NAME } from '@shared/brand'
import { Button, ErrorNote, Field } from '@ui'
import { useApi, useChange } from '../data'

const Out = ({ to, children }: { to: string; children: ReactNode }) => <a className="link" href={to} target="_blank" rel="noreferrer">{children}</a>

export function PlaidKeysForm({ onSaved, onCancel }: { onSaved?: () => void; onCancel?: () => void }) {
  const save = useChange('savePlaidKeys')
  const replacing = Boolean(useApi('getStatus').data?.plaid.environment)
  const banks = useApi('listConnections').data?.length ?? 0
  const [clientId, setClientId] = useState(''), [secret, setSecret] = useState('')
  const ready = clientId.trim() && secret.trim() && !save.isPending
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (ready) save.mutate([{ clientId, secret }], { onSuccess: () => { save.reset(); onSaved?.() } })
  }
  return (
    <form className="stack" onSubmit={submit}>
      {!replacing && <ol className="steps">
        <li><Out to="https://dashboard.plaid.com/signup">Make a free Plaid account</Out> and confirm your email.</li>
        <li><Out to="https://dashboard.plaid.com/trial-plan">Ask for the Trial plan</Out>. It is free, connects real banks, and is open to people in the US and Canada.</li>
        <li><Out to="https://dashboard.plaid.com/developers/keys">Open your keys</Out> and copy the client ID and the Production secret.</li>
      </ol>}
      {replacing && banks > 0 && <p className="notice">Use keys from the same Plaid account. Your connected banks only work with that one, and connecting them again under another uses new connections.</p>}
      <Field label="Client ID"><input className="input" autoFocus={Boolean(onCancel)} autoComplete="off" spellCheck={false} value={clientId} onChange={(e) => setClientId(e.target.value)} /></Field>
      <Field label="Secret" hint="The Production secret is for real banks. The Sandbox secret only has made-up ones."><input className="input" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} /></Field>
      <ErrorNote error={save.error} />
      <div className="row"><Button type="submit" look="primary" disabled={!ready}>{save.isPending ? 'Checking with Plaid' : 'Check and save'}</Button>{onCancel && <Button onClick={onCancel}>Cancel</Button>}</div>
      <p className="small faint">{APP_NAME} encrypts the keys on this computer and sends them only to Plaid.</p>
    </form>
  )
}

export function PlaidKeysSection() {
  const plaid = useApi('getStatus').data?.plaid
  const used = useApi('getConnectionsUsed').data
  const remove = useChange('deleteReadableKeys')
  const [editing, setEditing] = useState(false)
  if (!plaid) return null
  return (
    <section className="set" id="plaid-keys">
      <div><h2>Plaid keys</h2><p>Plaid is the service that talks to your banks. You need your own free account with them.</p></div>
      <div>
        {!plaid.environment || editing
          ? <PlaidKeysForm onSaved={() => setEditing(false)} {...(editing ? { onCancel: () => setEditing(false) } : {})} />
          : <>
            <div className="row wrap"><span className="tag good">Saved and encrypted</span><span>{plaid.environment === 'sandbox' ? 'They are for the sandbox, which only has made-up banks. Those are kept apart from your real data.' : 'They are for production, so real banks work.'}</span></div>
            {used && <p className="muted">{used.used} of the {used.limit} connections on Plaid's free Trial plan used, as counted on this computer. Removing a bank does not give one back. <Out to="https://dashboard.plaid.com/activity/usage">See Plaid's own count</Out></p>}
            <div className="row"><Button onClick={() => setEditing(true)}>Change keys</Button></div>
          </>}
        {plaid.readableFile && <div className="notice">
          <p>{APP_NAME} copied your keys out of <code>{plaid.readableFile}</code> and encrypted them. That file is no longer used, but anyone who opens it can read them.</p>
          <div className="row" style={{ marginTop: 8 }}><Button size="sm" disabled={remove.isPending} onClick={() => remove.mutate([])}>Delete that file</Button></div>
          <ErrorNote error={remove.error} />
        </div>}
      </div>
    </section>
  )
}
