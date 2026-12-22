import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

const shared = resolve(import.meta.dirname, 'src/shared')
const renderer = resolve(import.meta.dirname, 'src/renderer/src')

export default defineConfig({
  main: { resolve: { alias: { '@shared': shared } } },
  preload: {
    build: { rollupOptions: { output: { format: 'cjs', entryFileNames: 'index.cjs' } } }
  },
  renderer: {
    resolve: { alias: { '@shared': shared, '@ui': resolve(renderer, 'ui/index.ts'), '@': renderer } },
    plugins: [react()]
  }
})
