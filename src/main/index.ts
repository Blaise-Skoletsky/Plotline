import { homedir } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { APP_NAME } from '@shared/brand'
import type { ApiMethod, ApiResult } from '@shared/types'
import { createApi } from './api'

/** Fixed, so changing the app's name never moves the data. */
app.setPath('userData', process.env['APP_DATA_DIR'] ?? join(homedir(), '.trading-guidebook'))
app.setAppUserModelId('local.trading-guidebook')

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1360, height: 880, minWidth: 940, minHeight: 620,
    show: false, autoHideMenuBar: true, title: APP_NAME, backgroundColor: '#0E3B3E',
    ...(app.isPackaged ? {} : { icon: join(import.meta.dirname, '../../build/icon.ico') }),
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true }
  })
  window.once('ready-to-show', () => window.show())
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void window.loadURL(devUrl)
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

const hasLock = process.env['APP_DATA_DIR'] ? true : app.requestSingleInstanceLock()
if (!hasLock) app.quit()
else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows()
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  void app.whenReady().then(() => {
    const api = createApi({ dataDir: app.getPath('userData') })
    ipcMain.handle('api', async (_event, method: string, input: unknown[]): Promise<ApiResult> => {
      if (!Object.hasOwn(api, method)) return { ok: false, message: `Unknown request: ${method}` }
      try {
        const handler = api[method as ApiMethod] as (...args: unknown[]) => unknown
        return { ok: true, value: await handler(...input) }
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) }
      }
    })
    createWindow()
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
}
