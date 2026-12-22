/** A throwaway data folder holding only the sandbox keys, so no script here can ever reach a real bank. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export function sandboxFolder(name, out = 'out') {
  const keys = readFileSync(resolve('.env.sandbox'), 'utf8')
  if (!/^\s*PLAID_ENV\s*=\s*sandbox\s*$/m.test(keys)) throw new Error('.env.sandbox must say PLAID_ENV=sandbox')
  const dir = mkdtempSync(join(tmpdir(), `plotline-${name}-`))
  writeFileSync(join(dir, '.env'), keys)
  return {
    dir,
    /** Started from this folder, because the app reads the .env of the folder it starts in first. */
    launch: { args: [resolve(out, 'main/index.js')], cwd: dir, env: { ...process.env, APP_DATA_DIR: dir } },
    remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
