import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const shared = resolve(import.meta.dirname, 'src/shared')
const renderer = resolve(import.meta.dirname, 'src/renderer/src')

/** The development server needs a socket and inline scripts. What ships gets neither, and cannot reach any network at all. */
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
const strictPolicy: Plugin = {
  name: 'strict-policy', apply: 'build',
  transformIndexHtml: (html) => html.replace(/(http-equiv="Content-Security-Policy" content=")[^"]*/, `$1${POLICY}`)
}

export default defineConfig({
  main: { resolve: { alias: { '@shared': shared } } },
  preload: {
    build: { rollupOptions: { output: { format: 'cjs', entryFileNames: 'index.cjs' } } }
  },
  renderer: {
    resolve: { alias: { '@shared': shared, '@ui': resolve(renderer, 'ui/index.ts'), '@': renderer } },
    plugins: [react(), strictPolicy]
  }
})
