/** Keeps only the newest installer in release/. Any other version there moves to release/archive/<version>. */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
if (existsSync('release')) for (const file of readdirSync('release')) {
  const old = /^Plotline Setup (.+?)\.exe(\.blockmap)?$/.exec(file)?.[1]
  if (!old || old === version) continue
  const folder = join('release', 'archive', old)
  mkdirSync(folder, { recursive: true })
  renameSync(join('release', file), join(folder, file))
  console.log(`archived ${file}`)
}
