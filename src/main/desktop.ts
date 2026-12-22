import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, safeStorage, shell } from 'electron'
import { APP_NAME } from '@shared/brand'

/** Everything the data layer needs from Electron. Tests pass their own. */
export interface Desktop {
  encrypt(text: string): Uint8Array
  decrypt(data: Uint8Array): string
  openExternal(url: string): Promise<void>
  /** The chosen path, or null when the owner cancels. */
  saveTextFile(suggestedName: string, contents: string): Promise<string | null>
  /** Where Plaid keys may be, best place first. The owner is told to fill in the first one. */
  envFiles: string[]
}

export function electronDesktop(dataDir: string): Desktop {
  const inDataDir = join(dataDir, '.env')
  const requireEncryption = (): void => {
    if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
      throw new Error(`This computer cannot encrypt saved bank logins, so ${APP_NAME} will not store one. Sign in to your system account and try again.`)
    }
  }
  return {
    encrypt(text) { requireEncryption(); return safeStorage.encryptString(text) },
    decrypt(data) { requireEncryption(); return safeStorage.decryptString(Buffer.from(data)) },
    openExternal: (url) => shell.openExternal(url),
    async saveTextFile(suggestedName, contents) {
      const options = { defaultPath: join(app.getPath('documents'), suggestedName), filters: [{ name: 'Spreadsheet', extensions: ['csv'] }] }
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const { canceled, filePath } = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
      if (canceled || !filePath) return null
      await writeFile(filePath, contents, 'utf8')
      return filePath
    },
    // The working folder comes before the app path, which is the build folder when a built file is started directly.
    envFiles: app.isPackaged ? [inDataDir] : [join(process.cwd(), '.env'), join(app.getAppPath(), '.env'), inDataDir]
  }
}
