import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, safeStorage, shell, type OpenDialogOptions } from 'electron'
import { APP_NAME } from '@shared/brand'

export const BACKUP_EXTENSION = 'plotbackup'
const BACKUP = { name: `${APP_NAME} backup`, extensions: [BACKUP_EXTENSION] }
const FILTERS: Record<string, { name: string; extensions: string[] }> = { csv: { name: 'Spreadsheet', extensions: ['csv'] }, png: { name: 'Picture', extensions: ['png'] } }

/** Everything the data layer needs from Electron. Tests pass their own. */
export interface Desktop {
  encrypt(text: string): Uint8Array
  decrypt(data: Uint8Array): string
  openExternal(url: string): Promise<void>
  /** Asks where first. The chosen path, or null when the owner cancels. */
  saveFile(suggestedName: string, contents: string | Uint8Array): Promise<string | null>
  /** What is in the backup the owner picks, or null when they cancel. */
  pickBackup(): Promise<Uint8Array | null>
  version: string
  /** Where Plaid keys may be, best place first. The owner is told to fill in the first one. */
  envFiles: string[]
}

export function electronDesktop(dataDir: string): Desktop {
  const inDataDir = join(dataDir, '.env')
  const requireEncryption = (): void => {
    if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
      throw new Error(`This computer cannot encrypt saved bank logins, or your data, so ${APP_NAME} will not store them. Sign in to your system account and try again.`)
    }
  }
  return {
    encrypt(text) { requireEncryption(); return safeStorage.encryptString(text) },
    decrypt(data) { requireEncryption(); return safeStorage.decryptString(Buffer.from(data)) },
    version: app.getVersion(),
    openExternal: (url) => shell.openExternal(url),
    async saveFile(suggestedName, contents) {
      const options = { defaultPath: join(app.getPath('documents'), suggestedName), filters: [FILTERS[suggestedName.split('.').at(-1) ?? ''] ?? BACKUP] }
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const { canceled, filePath } = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
      if (canceled || !filePath) return null
      await writeFile(filePath, contents)
      return filePath
    },
    async pickBackup() {
      const options: OpenDialogOptions = { properties: ['openFile'], filters: [BACKUP] }
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const { canceled, filePaths } = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
      return canceled || !filePaths[0] ? null : readFile(filePaths[0])
    },
    // The working folder comes before the app path, which is the build folder when a built file is started directly.
    envFiles: app.isPackaged ? [inDataDir] : [join(process.cwd(), '.env'), join(app.getAppPath(), '.env'), inDataDir]
  }
}
