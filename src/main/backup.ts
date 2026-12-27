import { randomBytes } from 'node:crypto'
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { APP_NAME } from '@shared/brand'
import { openRaw, SCHEMA_VERSION, type Database } from './db'
import type { Desktop } from './desktop'
import { passwordKey, seal, unseal } from './vault'

const MAGIC = Buffer.from('PLOTLINE BACKUP 1\n')
const SALT = 16

const cleanUp = (path: string): void => { for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(path + suffix, { force: true }) }

/**
 * One file that opens with its password on any computer. Bank logins are inside, since a bank connected again would count twice.
 * The copy it works on is encrypted at every step, so nothing readable touches the disk.
 */
export async function makeBackup(database: Database, path: string, key: Buffer, person: unknown, password: string, desktop: Desktop): Promise<Buffer> {
  const copy = `${path}.backup`
  const copyKey = randomBytes(32)
  let contents: Buffer
  try {
    database.flush()
    copyFileSync(path, copy)
    const raw = openRaw(copy, key)
    try {
      raw.pragma('journal_mode = DELETE')
      raw.pragma('secure_delete = ON')
      for (const { id, token } of raw.prepare('SELECT id, access_token AS token FROM connections WHERE access_token IS NOT NULL').all() as { id: string; token: Buffer }[]) {
        raw.prepare('UPDATE connections SET access_token = ? WHERE id = ?').run(Buffer.from(desktop.decrypt(token)), id)
      }
      raw.pragma(`rekey = 'raw:${copyKey.toString('hex')}'`)
    } finally { raw.close() }
    contents = readFileSync(copy)
  } finally { cleanUp(copy) }
  const about = Buffer.from(JSON.stringify({ key: copyKey.toString('hex'), person }))
  const length = Buffer.alloc(4)
  length.writeUInt32LE(about.length)
  const salt = randomBytes(SALT)
  return Buffer.concat([MAGIC, salt, seal(await passwordKey(password, salt), Buffer.concat([length, about, contents]))])
}

/** Checks a backup and leaves its database at `target`, under this computer's key. */
export async function readBackup(file: Buffer, target: string, key: Buffer, password: string, desktop: Desktop): Promise<{ person: unknown }> {
  if (!file.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error(`That file is not a ${APP_NAME} backup.`)
  const salt = file.subarray(MAGIC.length, MAGIC.length + SALT)
  const derived = await passwordKey(password, salt)
  let inside: Buffer
  try {
    inside = unseal(derived, file.subarray(MAGIC.length + SALT))
  } catch {
    throw new Error('The password is not right, or the file is damaged.')
  }
  const split = 4 + inside.readUInt32LE(0)
  const about = JSON.parse(inside.subarray(4, split).toString()) as { key: string; person: unknown }
  cleanUp(target)
  writeFileSync(target, inside.subarray(split))
  try {
    const raw = openRaw(target, Buffer.from(about.key, 'hex'))
    try {
      if (raw.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('The backup is damaged.')
      if ((raw.pragma('user_version', { simple: true }) as number) > SCHEMA_VERSION) throw new Error(`This backup was made by a newer version of ${APP_NAME}. Update the app first.`)
      for (const { id, token } of raw.prepare('SELECT id, access_token AS token FROM connections WHERE access_token IS NOT NULL').all() as { id: string; token: Buffer }[]) {
        raw.prepare('UPDATE connections SET access_token = ? WHERE id = ?').run(Buffer.from(desktop.encrypt(token.toString())), id)
      }
      raw.pragma(`rekey = 'raw:${key.toString('hex')}'`)
    } finally { raw.close() }
  } catch (error) {
    cleanUp(target)
    throw error
  }
  return { person: about.person }
}
