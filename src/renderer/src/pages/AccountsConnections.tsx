import { useState } from 'react'
import type { Connection } from '@shared/types'
import { Button, Dialog, ErrorNote } from '@ui'
import { APP_NAME } from '@shared/brand'
import { useApi, useChange } from '../data'
import { fullDate, toIso, today } from '../format'
import { count } from './TransactionHelpers'
import './Accounts.css'

export function ago(iso: string | null): string {
  if (!iso) return 'Not updated yet'
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (minutes < 1) return 'Updated just now'
  if (minutes < 60) return `Updated ${count(minutes, 'minute')} ago`
  if (minutes < 60 * 24) return `Updated ${count(Math.round(minutes / 60), 'hour')} ago`
  const day = toIso(new Date(iso))
  return day === today() ? 'Updated today' : `Updated ${fullDate(day)}`
}

/** Each bank with its state, and what to do when something is wrong. */
export function Connections({ onReconnect, removable }: { onReconnect: (connection: Connection) => void; removable?: boolean }) {
  const connections = useApi('listConnections')
  const real = useApi('getStatus').data?.plaid.environment === 'production'
  const remove = useChange('removeConnection')
  const [removing, setRemoving] = useState<Connection | null>(null)
  if (!connections.data) return <ErrorNote error={connections.error} />
  return (
    <div>
      {connections.data.map((c) => (
        <div className="conn" key={c.id}>
          <div className="grow">
            <div style={{ fontWeight: 560 }}>{c.institution}</div>
            <div className="small muted">{count(c.accountCount, 'account')}. {ago(c.lastSyncedAt)}.</div>
          </div>
          {c.status.type !== 'ok' && <Button size="sm" onClick={() => onReconnect(c)}>Sign in again</Button>}
          {removable && <Button size="sm" look="danger" onClick={() => { remove.reset(); setRemoving(c) }}>Remove</Button>}
          {c.status.type === 'needs_login' && <div className="notice" style={{ flexBasis: '100%' }}>{c.institution} wants you to sign in again. New transactions wait until you do.</div>}
          {c.status.type === 'error' && <div className="notice bad" style={{ flexBasis: '100%' }}>{c.status.message} {APP_NAME} will try again by itself. If it keeps failing, sign in again. Do not remove the bank, because connecting it again uses another of Plaid's 10 free connections.</div>}
        </div>
      ))}
      {removing && (
        <Dialog title={`Remove ${removing.institution}?`} onClose={() => setRemoving(null)}>
          <p>This deletes its {count(removing.accountCount, 'account')} and all their transactions from {APP_NAME}, along with your notes, tags and category changes on them. Nothing happens at the bank. This cannot be undone.</p>
          {real && <p className="notice">Plaid does not give the connection back. Adding {removing.institution} again later uses another of the 10 on its free plan.</p>}
          <ErrorNote error={remove.error} />
          <div className="dialog-foot"><Button onClick={() => setRemoving(null)}>Keep it</Button><Button look="danger" disabled={remove.isPending} onClick={() => remove.mutate([removing.id], { onSuccess: () => setRemoving(null) })}>Remove {removing.institution}</Button></div>
        </Dialog>
      )}
    </div>
  )
}
