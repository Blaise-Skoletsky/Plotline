import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('desktop', {
  call: (method: string, input: unknown[]) => ipcRenderer.invoke('api', method, input)
})
