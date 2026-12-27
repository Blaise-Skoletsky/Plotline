import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, session, shell } from 'electron'
import { APP_NAME } from '@shared/brand'
import type { ApiMethod, ApiResult } from '@shared/types'
import { createApi } from './api'

/** Fixed, so changing the app's name never moves the data. */
app.setPath('userData', process.env['APP_DATA_DIR'] ?? join(homedir(), '.trading-guidebook'))
app.setAppUserModelId('local.trading-guidebook')

/** Only a build that was not installed may load the screen from a development server. */
const devUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
const screenFile = join(import.meta.dirname, '../renderer/index.html')
/** The one page allowed to ask for data. */
const isOurs = (url: string | undefined): boolean => url !== undefined && (devUrl ? new URL(url).origin === new URL(devUrl).origin : url.split(/[?#]/)[0] === pathToFileURL(screenFile).href)

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1360, height: 880, minWidth: 940, minHeight: 620,
    show: false, autoHideMenuBar: true, title: APP_NAME, backgroundColor: '#0E3B3E',
    ...(app.isPackaged ? {} : { icon: join(import.meta.dirname, '../../build/icon.ico') }),
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, devTools: !app.isPackaged, spellcheck: false }
  })
  window.once('ready-to-show', () => window.show())
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())
  if (devUrl) void window.loadURL(devUrl)
  else void window.loadFile(screenFile)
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
    // Nothing here needs the camera, location, notifications or any other permission.
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    let api: ReturnType<typeof createApi>
    try {
      api = createApi({ dataDir: app.getPath('userData'), onLocked: () => { for (const window of BrowserWindow.getAllWindows()) window.webContents.reload() } })
    } catch (error) {
      dialog.showErrorBox(`${APP_NAME} could not start`, error instanceof Error ? error.message : String(error))
      app.quit()
      return
    }
    ipcMain.handle('api', async (event, method: unknown, input: unknown): Promise<ApiResult> => {
      if (!isOurs(event.senderFrame?.url) || typeof method !== 'string' || !Array.isArray(input)) return { ok: false, message: 'That request was refused.' }
      if (!Object.hasOwn(api, method)) return { ok: false, message: `Unknown request: ${method}` }
      try {
        const handler = api[method as ApiMethod] as (...args: unknown[]) => unknown
        return { ok: true, value: await handler(...input) }
      } catch (error) {
        // The database's own words help nobody and can quote what is stored.
        if (error instanceof Error && error.name === 'SqliteError') return { ok: false, message: `${APP_NAME} could not read or save that. Close the app, open it again and try once more.` }
        return { ok: false, message: error instanceof Error ? error.message : String(error) }
      }
    })
    createWindow()
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
}
