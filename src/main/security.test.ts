import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Sqlite from 'better-sqlite3-multiple-ciphers'
import { describe, expect, it } from 'vitest'
import { FakePlaid, purchase, start, type Harness } from './testing/harness'

const PASSWORD = 'correct horse battery'

async function withBank(): Promise<Harness & { plaid: FakePlaid }> {
  const plaid = new FakePlaid()
  plaid.pages.set('', { next_cursor: 'c1', added: [purchase('a', 40, 'Zanzibar Books')] })
  const harness = start({ fetch: plaid.fetch })
  await harness.core.connectSandboxBank()
  await harness.core.saveSettings({ birthYear: 1987, grossSalary: 9_123_400 })
  return Object.assign(harness, { plaid })
}
/** Every byte of every file the app wrote. */
const onDisk = (dir: string): string => readdirSync(dir, { recursive: true }).map((f) => join(dir, String(f))).filter((f) => statSync(f).isFile() && !f.endsWith('.env')).map((f) => readFileSync(f, 'latin1')).join('')
const merchants = async ({ core }: Harness) => (await core.listTransactions({})).rows.map((t) => t.merchant)

/** Puts the files back the way versions before 0.2 left them. */
function makeReadable(harness: Harness): void {
  const { dataDir, core } = harness
  core.close()
  const { key } = JSON.parse(Buffer.from(readFileSync(join(dataDir, 'data.key')).map((b) => b ^ harness.system.account)).toString()) as { key: string }
  const raw = new Sqlite(join(dataDir, 'sandbox.db'))
  raw.pragma(`key = 'raw:${key}'`)
  raw.pragma('journal_mode = DELETE')
  raw.pragma("rekey = ''")
  raw.close()
  writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({
    profile: 'live', theme: 'dark',
    demo: { filingStatus: 'single', stateTaxRate: 0.05, birthYear: 1997, grossSalary: 1, retirementContributionRate: 0 },
    live: { filingStatus: 'head', stateTaxRate: 0.05, birthYear: 1987, grossSalary: 9_123_400, retirementContributionRate: 0 }
  }))
  for (const file of ['data.key', 'settings.enc']) rmSync(join(dataDir, file))
}

describe('what is on disk', () => {
  it('has no merchant, bank, balance or salary that can be read', async () => {
    const harness = await withBank()
    for (const closed of [false, true]) {
      if (closed) harness.core.close()
      const bytes = onDisk(harness.dataDir)
      for (const secret of ['Zanzibar', 'ZANZIBAR', 'Platypus', 'CREATE TABLE', 'SQLite format', '9123400', 'birthYear', 'access-1']) expect(bytes).not.toContain(secret)
    }
  })

  it('is encrypted the first time a newer version opens older files, with nothing lost', async () => {
    const harness = await withBank()
    makeReadable(harness)
    // A crash can leave rows that are only in the write-ahead log.
    const old = new Sqlite(join(harness.dataDir, 'sandbox.db'))
    old.pragma('journal_mode = WAL')
    old.prepare("UPDATE transactions SET notes = 'Quokka note'").run()
    expect(onDisk(harness.dataDir)).toContain('Zanzibar')
    old.close()

    const core = harness.restart()
    expect(await merchants(harness)).toEqual(['Zanzibar Books'])
    expect((await core.listTransactions({})).rows[0]!.notes).toBe('Quokka note')
    expect(core.getSettings()).toMatchObject({ theme: 'dark', filingStatus: 'head', grossSalary: 9_123_400 })
    expect(await core.sync()).toMatchObject({ connections: 1, errors: [] })
    core.close()
    const bytes = onDisk(harness.dataDir)
    for (const secret of ['Zanzibar', 'Quokka', '9123400', 'SQLite format']) expect(bytes).not.toContain(secret)
    expect(readdirSync(harness.dataDir).sort()).toEqual(['.env', 'data.key', 'sandbox.db', 'settings.enc'])
  })
})

describe('Plaid keys', () => {
  it('moves from the readable file into the encrypted settings, and works once that file is gone', async () => {
    const harness = await withBank(), file = join(harness.dataDir, '.env')
    expect(harness.core.getStatus()).toMatchObject({ plaid: { environment: 'sandbox', readableFile: file } })
    for (const part of ['test-client', 'test-secret-value']) expect(onDisk(harness.dataDir)).not.toContain(part)
    await harness.core.deleteReadableKeys()
    expect(existsSync(file)).toBe(false)
    const core = harness.restart()
    expect(core.getStatus()).toMatchObject({ plaid: { environment: 'sandbox', readableFile: null } })
    expect(await core.sync()).toMatchObject({ connections: 1, errors: [] })
  })
})

describe('the app password', () => {
  it('closes everything until it is typed, also after a restart', async () => {
    const harness = await withBank()
    await expect(harness.core.setPassword({ current: null, next: 'short' })).rejects.toThrow('at least')
    await harness.core.setPassword({ current: null, next: PASSWORD })
    await harness.core.lock()
    const core = harness.restart()
    expect(core.getSecurity()).toEqual({ state: 'locked', hasPassword: true })
    for (const call of [() => core.listAccounts(), () => core.getSettings(), () => core.getStatus(), () => core.sync(), () => core.setPassword({ current: null, next: null }), () => core.deleteEverything({ anyway: true })]) expect(call).toThrow('locked')
    await expect(core.unlock('wrong password')).rejects.toThrow('not right')
    await core.unlock(PASSWORD)
    expect(await merchants(harness)).toEqual(['Zanzibar Books'])
  })

  it('needs the old one to change or remove it', async () => {
    const harness = await withBank()
    await harness.core.setPassword({ current: null, next: PASSWORD })
    await expect(harness.core.setPassword({ current: 'not it at all', next: null })).rejects.toThrow('not right')
    await harness.core.setPassword({ current: PASSWORD, next: null })
    expect(harness.restart().getSecurity()).toEqual({ state: 'open', hasPassword: false })
    expect(await merchants(harness)).toEqual(['Zanzibar Books'])
  })
})

describe('another computer', () => {
  it('cannot open a copy of the files, and can set them aside without deleting them', async () => {
    const harness = await withBank()
    harness.system.account = 0x33
    const core = harness.restart()
    expect(core.getSecurity()).toMatchObject({ state: 'lost' })
    expect(() => core.listAccounts()).toThrow('locked')
    await core.startOver()
    await core.setProfile('live')
    expect(await core.listAccounts()).toEqual([])
    const aside = readdirSync(harness.dataDir).find((f) => f.startsWith('set-aside-'))!
    expect(readdirSync(join(harness.dataDir, aside))).toContain('sandbox.db')
  })

  it('can restore a backup with its password, bank logins included', async () => {
    const harness = await withBank()
    await harness.core.createBackup({ password: PASSWORD })
    const backup = Buffer.from(harness.backup!)
    for (const secret of ['Zanzibar', 'access-1', '9123400', 'SQLite format']) expect(backup.includes(secret)).toBe(false)
    expect(readdirSync(harness.dataDir).filter((f) => f.includes('backup'))).toEqual([])

    const other = start({ fetch: harness.plaid.fetch })
    other.system.account = 0x33
    other.restart()
    if ((await other.core.getSecurity()).state === 'lost') { await other.core.startOver(); await other.core.setProfile('live') }
    other.backup = backup
    await expect(other.core.restoreBackup({ password: 'not the password' })).rejects.toThrow('not right')
    expect(await other.core.restoreBackup({ password: PASSWORD })).toEqual({ type: 'restored' })
    expect(await merchants(other)).toEqual(['Zanzibar Books'])
    expect(await other.core.getSettings()).toMatchObject({ birthYear: 1987 })
    expect(await other.core.sync()).toMatchObject({ connections: 1, errors: [] })
    expect(onDisk(other.dataDir)).not.toContain('Zanzibar')

    const damaged = Buffer.from(backup)
    damaged[damaged.length - 1]! ^= 1
    other.backup = damaged
    await expect(other.core.restoreBackup({ password: PASSWORD })).rejects.toThrow('damaged')
    other.backup = Buffer.from('hello')
    await expect(other.core.restoreBackup({ password: PASSWORD })).rejects.toThrow('not a')
    expect(await merchants(other)).toEqual(['Zanzibar Books'])
  })
})

describe('deleting everything', () => {
  it('disconnects the banks first, then leaves no data and no Plaid keys', async () => {
    const harness = await withBank()
    harness.plaid.fail('/item/remove', 'OFFLINE', 'OFFLINE', 'OFFLINE')
    expect(await harness.core.deleteEverything({ anyway: false })).toEqual({ type: 'still connected', banks: ['First Platypus Bank'] })
    expect(await merchants(harness)).toEqual(['Zanzibar Books'])
    harness.plaid.fail('/item/remove')
    expect(await harness.core.deleteEverything({ anyway: false })).toEqual({ type: 'deleted' })
    expect(harness.plaid.requests.at(-1)).toMatchObject({ path: '/item/remove', body: { access_token: 'access-1' } })
    expect(await harness.core.getStatus()).toMatchObject({ profile: 'demo', plaid: { environment: null } })
    await harness.core.setProfile('live')
    expect(await harness.core.listAccounts()).toEqual([])
    expect(existsSync(join(harness.dataDir, '.env'))).toBe(false)
  })
})

it('only opens sign-in pages that belong to Plaid', async () => {
  const plaid = new FakePlaid()
  const { core, opened } = start({ fetch: async (input, init) => {
    const answer = await plaid.fetch(input, init)
    return Response.json({ ...await answer.json() as object, hosted_link_url: 'https://secure.plaid.com.evil.example/x' })
  } })
  await expect(core.connectBank()).rejects.toThrow('not theirs')
  expect(opened).toEqual([])
})
