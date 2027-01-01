import { ExternalLink } from 'lucide-react'
import type { Connection } from '@shared/types'
import { Button, Dialog, ErrorNote } from '@ui'
import { APP_NAME } from '@shared/brand'
import { useApi, useChange } from '../data'
import { PlaidKeysForm } from './PlaidKeys'

/** Connecting always happens in the live profile, so from the demo it says so and switches first. `again` signs in to a bank that is already connected. */
export function ConnectBank({ onClose, again }: { onClose: () => void; again?: Connection | undefined }) {
  const used = useApi('getConnectionsUsed').data
  const here = useApi('listConnections').data ?? []
  const status = useApi('getStatus').data
  const switchTo = useChange('setProfile')
  const connect = useChange('connectBank')
  const sandbox = useChange('connectSandboxBank')
  const cancel = useChange('cancelConnect')
  if (!status) return null
  const demo = status.profile === 'demo', real = status.plaid.environment === 'production'
  const start = async (how: 'browser' | 'sandbox') => {
    try {
      if (demo) await switchTo.mutateAsync(['live'])
      await (how === 'sandbox' ? sandbox.mutateAsync([]) : connect.mutateAsync(again ? [again.id] : []))
    } catch { /* Each change keeps its own error, shown below. */ }
  }
  const busy = switchTo.isPending || connect.isPending || sandbox.isPending
  const done = connect.data?.type === 'connected' ? connect.data : sandbox.data

  if (!status.plaid.environment) {
    return (
      <Dialog title="Add your Plaid keys first" onClose={onClose}>
        <p>{APP_NAME} reads your banks through Plaid, a service banks already work with. You use your own free Plaid account, so nobody else sits in between.</p>
        <PlaidKeysForm onCancel={onClose} />
      </Dialog>
    )
  }
  if (done) {
    return (
      <Dialog title={`${done.institution} is connected`} onClose={onClose}>
        <p>Its accounts and transactions are in {APP_NAME} now. A bank can take a few minutes to send its full history, so older months may show up a little later.</p>
        <div className="dialog-foot"><Button look="primary" onClick={onClose}>See accounts</Button></div>
      </Dialog>
    )
  }
  if (connect.isPending) {
    return (
      <Dialog title="Finish in your browser" onClose={onClose}>
        <div className="waiting"><ExternalLink size={20} /><p>Plaid opened a page in your browser. Pick your bank and sign in there. Your password goes to Plaid and your bank, never to {APP_NAME}.</p></div>
        <p className="muted">Keep {APP_NAME} open until this window says the bank is connected. Its data can take a minute to arrive after Plaid says you are done.</p>
        <div className="dialog-foot"><ErrorNote error={cancel.error} /><Button disabled={cancel.isPending} onClick={() => cancel.mutate([])}>Cancel</Button></div>
      </Dialog>
    )
  }
  return (
    <Dialog title={again ? `Sign in to ${again.institution} again` : 'Connect a bank'} onClose={onClose}>
      {demo
        ? <p>You are looking at demo data. Connecting a bank switches {APP_NAME} to your own data, which starts empty. The demo stays as it is, and you can go back to it in Settings.</p>
        : <p>Plaid opens in your browser, where you pick your bank and sign in. {APP_NAME} gets read access to balances and transactions. It cannot move money.</p>}
      {connect.data?.type === 'cancelled' && <div className="notice">{again ? 'You did not finish signing in.' : 'No bank was connected.'}</div>}
      {connect.data?.type === 'duplicate' && <div className="notice">{connect.data.institution} is already connected, so it was not added again. If it has stopped updating, close this and choose Sign in again next to it.</div>}
      {real && !again && <div className={`notice ${used && used.used >= used.limit ? 'bad' : ''}`}>
        <p><b>{used && used.used >= used.limit ? `This computer has used all ${used.limit} free connections.` : used ? `This uses connection ${used.used + 1} of ${used.limit}.` : 'This uses one of 10 connections.'}</b> Plaid's free Trial plan allows 10 banks in total, and removing a bank does not give one back.{used && used.used >= used.limit && ' Plaid will refuse another one unless you move to a paid plan.'}</p>
        {!demo && here.length > 0 && <p>Already connected: {here.map((c) => c.institution).join(', ')}.</p>}
      </div>}
      <ErrorNote error={switchTo.error ?? connect.error ?? sandbox.error} />
      <div className="dialog-foot">
        {status.plaid.environment === 'sandbox' && !again && <Button disabled={busy} onClick={() => void start('sandbox')}>{sandbox.isPending ? 'Adding the test bank' : 'Add a test bank'}</Button>}
        <Button look="primary" disabled={busy} onClick={() => void start('browser')}>{demo ? 'Switch to my data and connect' : 'Open Plaid'}</Button>
      </div>
      {status.plaid.environment === 'sandbox' && !again && <p className="small faint">Your Plaid keys are for the sandbox, so only made-up banks work. A test bank skips the browser step.</p>}
    </Dialog>
  )
}
