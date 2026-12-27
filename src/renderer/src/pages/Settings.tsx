import { useEffect, useRef, useState } from 'react'
import { Landmark, RefreshCw } from 'lucide-react'
import type { Connection, FilingStatus, Profile, Settings as Saved } from '@shared/types'
import { Button, ErrorNote, Field, NumberInput, Page, Panel, Segmented } from '@ui'
import { APP_NAME } from '@shared/brand'
import { useApi, useChange } from '../data'
import { ConnectBank } from './AccountsConnect'
import { Connections, SyncSummary } from './AccountsConnections'
import { SecuritySections } from './SettingsSecurity'
import './Settings.css'

const filing: { value: FilingStatus; label: string }[] = [{ value: 'single', label: 'Single' }, { value: 'married', label: 'Married, filing together' }, { value: 'head', label: 'Head of household' }]

/** Typing saves itself after a pause, and right away when the page closes. */
function TaxDetails({ settings }: { settings: Saved }) {
  const save = useChange('saveSettings')
  const [draft, setDraft] = useState(settings)
  const waiting = useRef<Partial<Saved>>({})
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const flush = useRef(() => {})
  flush.current = () => {
    clearTimeout(timer.current)
    if (!Object.keys(waiting.current).length) return
    save.mutate([waiting.current])
    waiting.current = {}
  }
  useEffect(() => () => flush.current(), [])
  const set = (patch: Partial<Saved>) => {
    setDraft((d) => ({ ...d, ...patch }))
    waiting.current = { ...waiting.current, ...patch }
    clearTimeout(timer.current)
    timer.current = setTimeout(() => flush.current(), 500)
  }
  const thisYear = new Date().getFullYear()
  return (
    <>
      <div className="form-2">
        <Field label="Filing status"><select className="input" value={draft.filingStatus} onChange={(e) => set({ filingStatus: filing.find((f) => f.value === e.target.value)?.value ?? 'single' })}>{filing.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}</select></Field>
        <Field label="Gross salary per year" hint="Before tax and deductions."><NumberInput unit="cents" min={0} value={draft.grossSalary} onChange={(grossSalary) => set({ grossSalary })} /></Field>
        <Field label="State income tax rate" hint="0 if your state has none."><NumberInput unit="percent" min={0} max={0.2} value={draft.stateTaxRate} onChange={(stateTaxRate) => set({ stateTaxRate })} /></Field>
        <Field label="401(k) contribution" hint="Share of salary, before tax."><NumberInput unit="percent" min={0} max={1} value={draft.retirementContributionRate} onChange={(retirementContributionRate) => set({ retirementContributionRate })} /></Field>
        <Field label="Birth year"><NumberInput min={1900} max={thisYear} value={draft.birthYear} onChange={(birthYear) => { if (Number.isInteger(birthYear)) set({ birthYear }) }} /></Field>
      </div>
      <div className="small faint" role="status">{save.isPending ? 'Saving' : save.isSuccess ? 'Saved' : 'Changes save as you type.'}</div>
      <ErrorNote error={save.error} />
    </>
  )
}

export function Settings() {
  const status = useApi('getStatus')
  const settings = useApi('getSettings')
  const connections = useApi('listConnections')
  const setProfile = useChange('setProfile')
  const save = useChange('saveSettings')
  const sync = useChange('sync')
  const [connecting, setConnecting] = useState<{ again?: Connection } | null>(null)
  const error = status.error ?? settings.error ?? connections.error
  if (!status.data || !settings.data || !connections.data) return <Page title="Settings"><ErrorNote error={error} /></Page>
  const { profile, plaid } = status.data
  const profiles: { value: Profile; name: string; text: string }[] = [
    { value: 'demo', name: 'Demo data', text: 'A made-up person with two years of history. Try anything, none of it is yours.' },
    { value: 'live', name: 'My data', text: 'Your own banks and accounts. Empty until you connect one or add an account by hand.' }
  ]
  return (
    <Page title="Settings">
      <ErrorNote error={error} />
      <Panel className="settings">
        <section className="set">
          <div><h2>Data</h2><p>The two are kept in separate files on this computer. Switching changes what you see and deletes nothing.</p></div>
          <div>
            <div className="profile-pick" role="group" aria-label="Which data to show">{profiles.map((p) => <button type="button" key={p.value} aria-pressed={profile === p.value} disabled={setProfile.isPending} onClick={() => { if (p.value !== profile) setProfile.mutate([p.value]) }}><b>{p.name}</b><span className="small muted">{p.text}</span></button>)}</div>
            <ErrorNote error={setProfile.error} />
          </div>
        </section>
        <section className="set">
          <div><h2>Connected banks</h2><p>{profile === 'demo' ? 'These belong to the demo.' : `${APP_NAME} can read balances and transactions. It cannot move money.`}</p></div>
          <div>
            {connections.data.length ? <Connections removable={profile === 'live'} onReconnect={(again) => setConnecting({ again })} /> : <p className="muted">No banks connected yet.</p>}
            <div className="row"><Button onClick={() => setConnecting({})}><Landmark size={16} />Connect a bank</Button>{connections.data.length > 0 && <Button disabled={sync.isPending} onClick={() => sync.mutate([])}><RefreshCw size={16} />{sync.isPending ? 'Syncing' : 'Sync all'}</Button>}</div>
            {sync.data && <SyncSummary report={sync.data} />}
            <ErrorNote error={sync.error} />
          </div>
        </section>
        <section className="set">
          <div><h2>Plaid keys</h2><p>Plaid is the service that talks to your banks. You need your own free account with them.</p></div>
          <div>
            {plaid.configured
              ? <div className="row wrap"><span className="tag good">Keys found</span><span>{plaid.environment === 'sandbox' ? 'They are for the sandbox, which only has made-up banks. What you connect with them is kept apart from your real data.' : 'They are for production, so real banks work.'}</span></div>
              : <div className="row"><span className="tag warn">No keys yet</span></div>}
            <p className="muted">{plaid.configured ? 'To change them, edit' : 'Copy the client ID and secret from the Plaid dashboard into'} <code>{plaid.keysFile}</code>, then restart the app. The names are <code>PLAID_CLIENT_ID</code>, <code>PLAID_SECRET</code> and <code>PLAID_ENV</code>. {APP_NAME} never shows their values.</p>
          </div>
        </section>
        <section className="set">
          <div><h2>Theme</h2></div>
          <div><div><Segmented label="Theme" value={settings.data.theme} options={[{ value: 'system', label: 'Match Windows' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} onChange={(theme) => save.mutate([{ theme }])} /></div><ErrorNote error={save.error} /></div>
        </section>
        <section className="set">
          <div><h2>Tax details</h2><p>Used for the tax estimate and as the starting point of a life plan.</p></div>
          <div><TaxDetails key={profile} settings={settings.data} /></div>
        </section>
        <SecuritySections profile={profile} />
        <p className="small faint">{APP_NAME} {status.data.version}</p>
      </Panel>
      {connecting && <ConnectBank again={connecting.again} onClose={() => setConnecting(null)} />}
    </Page>
  )
}
