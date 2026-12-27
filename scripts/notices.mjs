/** Writes the licences of everything that ships inside the app. Most of them require it. Electron adds its own beside this file. */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const own = JSON.parse(readFileSync('package.json', 'utf8'))
/** These are only needed to build, so nothing of them is in the app. */
const TOOLS = /^(@types\/|@vitejs\/|electron|playwright|typescript|vite)/
const queue = [...Object.keys(own.dependencies), ...Object.keys(own.devDependencies).filter((n) => !TOOLS.test(n))].map((name) => [name, '.'])
const seen = new Map()
while (queue.length) {
  const [name, from] = queue.pop()
  let folder = from, at
  while (!existsSync(at = join(folder, 'node_modules', name, 'package.json'))) {
    if (folder === '.') throw new Error(`${name} is not installed`)
    folder = dirname(folder)
  }
  const home = dirname(at), about = JSON.parse(readFileSync(at, 'utf8')), id = `${name} ${about.version}`
  if (seen.has(id)) continue
  const file = readdirSync(home).find((f) => /^(licen[cs]e|copying)/i.test(f))
  seen.set(id, `${id}\nLicence: ${about.license ?? 'see below'}\n\n${file ? readFileSync(join(home, file), 'utf8').trim() : `No licence file came with this package. ${about.homepage ?? ''}`}`)
  queue.push(...Object.keys(about.dependencies ?? {}).map((next) => [next, home]))
}
writeFileSync('out/THIRD-PARTY-NOTICES.txt', [...seen.keys()].sort().map((id) => seen.get(id)).join(`\n\n${'-'.repeat(78)}\n\n`))
console.log(`${seen.size} licences`)
