import { app, powerMonitor } from 'electron'
import type { ApiHandlers } from '@shared/types'
import { createCore } from './core'
import { electronDesktop } from './desktop'

/** How long the computer can sit unused before a password is asked for again. */
const IDLE_SECONDS = 10 * 60

export function createApi({ dataDir, onLocked }: { dataDir: string; onLocked: () => void }): ApiHandlers {
  const { close, lockIfIdle, ...handlers } = createCore({ dataDir, desktop: electronDesktop(dataDir), onLocked })
  app.once('will-quit', close)
  powerMonitor.on('lock-screen', lockIfIdle)
  powerMonitor.on('suspend', lockIfIdle)
  setInterval(() => { if (powerMonitor.getSystemIdleTime() >= IDLE_SECONDS) lockIfIdle() }, 30_000).unref()
  return handlers
}
