import { app } from 'electron'
import type { ApiHandlers } from '@shared/types'
import { createCore } from './core'
import { electronDesktop } from './desktop'

export function createApi({ dataDir }: { dataDir: string }): ApiHandlers {
  const { close, ...handlers } = createCore({ dataDir, desktop: electronDesktop(dataDir) })
  app.once('will-quit', close)
  return handlers
}
