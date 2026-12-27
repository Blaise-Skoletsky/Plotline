import { useEffect, useState } from 'react'
import { APP_NAME } from '@shared/brand'
import type { Security } from '@shared/types'
import { Button, ErrorNote, Field } from '@ui'
import { useChange } from '../data'
import logo from '../assets/logo-small.svg'
import './Settings.css'

export function Locked({ state }: { state: Exclude<Security['state'], 'open'> }) {
  const unlock = useChange('unlock'), startOver = useChange('startOver')
  const [password, setPassword] = useState('')
  const [forgot, setForgot] = useState(false)
  // The chosen theme is locked away with everything else.
  useEffect(() => { document.documentElement.dataset['theme'] = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' }, [])
  const lost = state === 'lost'
  return (
    <main className="locked">
      <div className="panel">
        <img src={logo} width={44} height={44} alt="" />
        <h1>{lost ? 'This data belongs to another Windows account' : APP_NAME}</h1>
        {lost
          ? <p className="muted">The files here were encrypted by a different Windows account or computer, so {APP_NAME} cannot open them. Start empty, then restore a backup in Settings if you have one.</p>
          : <form onSubmit={(e) => { e.preventDefault(); if (password && !unlock.isPending) unlock.mutate([password], { onError: () => setPassword('') }) }}>
            <Field label="Password"><input className="input" type="password" autoFocus autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            <Button type="submit" look="primary" disabled={!password || unlock.isPending}>{unlock.isPending ? 'Opening' : 'Open'}</Button>
          </form>}
        <ErrorNote error={unlock.error ?? startOver.error} />
        {!lost && !forgot && <button type="button" className="link" onClick={() => setForgot(true)}>I forgot my password</button>}
        {!lost && forgot && <p className="muted">Nobody can recover it. You can start empty and connect your banks again, or restore a backup. The locked files are kept in a folder beside the new ones.</p>}
        {(lost || forgot) && <Button disabled={startOver.isPending} onClick={() => startOver.mutate([])}>Start empty</Button>}
      </div>
    </main>
  )
}
