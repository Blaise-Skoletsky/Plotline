import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, scrypt, type ScryptOptions } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, openSync, readdirSync, readFileSync, renameSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { APP_NAME } from '@shared/brand'
import type { Desktop } from './desktop'
import { isPlainDatabase } from './db'

export const PASSWORD_LENGTH = 10
export const checkPassword = (password: string): void => {
  if (typeof password !== 'string' || password.length < PASSWORD_LENGTH) throw new Error(`Use at least ${PASSWORD_LENGTH} characters.`)
}

/** iv, then tag, then AES-256-GCM output. Opening throws when anything was changed or the key is wrong. */
export function seal(key: Buffer, plain: Uint8Array): Buffer {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([cipher.update(plain), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body])
}
export function unseal(key: Buffer, sealed: Uint8Array): Buffer {
  const data = Buffer.from(sealed)
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12), { authTagLength: 16 })
  decipher.setAuthTag(data.subarray(12, 28))
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()])
}
/** A separate key for each use, so no two kinds of file share one. */
export const subkey = (key: Buffer, use: string): Buffer => Buffer.from(hkdfSync('sha256', key, '', use, 32))

/** Slow on purpose, about a third of a second and 128 MB a guess. */
export function passwordKey(password: string, salt: Buffer): Promise<Buffer> {
  const cost: ScryptOptions = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 2 ** 20 }
  return new Promise((resolve, reject) => scrypt(password.normalize('NFKC'), salt, 32, cost, (error, key) => error ? reject(error) : resolve(key)))
}

/** Replaces a file in one step, so a power cut leaves the old one or the new one. */
export function replaceFile(path: string, contents: string | Uint8Array): void {
  const handle = openSync(`${path}.tmp`, 'w')
  try { writeSync(handle, Buffer.from(contents as Uint8Array)); fsyncSync(handle) } finally { closeSync(handle) }
  renameSync(`${path}.tmp`, path)
}

type Inside = { type: 'key'; key: string } | { type: 'password'; salt: string; sealed: string }

/**
 * Holds the one random key that everything on disk is encrypted with.
 * The key is wrapped by the system account, and by the app password too when there is one.
 */
export class Vault {
  readonly #path: string
  readonly #dir: string
  readonly #desktop: Desktop
  #inside: Inside | null = null
  #key: Buffer | null = null

  constructor(dataDir: string, desktop: Desktop) {
    this.#dir = dataDir
    this.#path = join(dataDir, 'data.key')
    this.#desktop = desktop
    this.load()
  }

  /** `lost` means there is data here that this system account cannot open. */
  get state(): 'open' | 'locked' | 'lost' { return this.#key ? 'open' : this.#inside ? 'locked' : 'lost' }
  get hasPassword(): boolean { return this.#inside?.type === 'password' }
  get key(): Buffer {
    if (!this.#key) throw new Error(`${APP_NAME} is locked.`)
    return this.#key
  }

  load(): void {
    this.#inside = null
    this.#key = null
    if (existsSync(this.#path)) {
      try {
        this.#inside = JSON.parse(this.#desktop.decrypt(readFileSync(this.#path))) as Inside
      } catch { return }
      if (this.#inside.type === 'key') this.#key = Buffer.from(this.#inside.key, 'hex')
    } else if (!this.#hasEncryptedData()) {
      this.#save({ type: 'key', key: randomBytes(32).toString('hex') })
      this.load()
    }
  }

  async unlock(password: string): Promise<void> {
    if (this.#inside?.type !== 'password') return
    this.#key = await this.#open(this.#inside, password)
  }
  lock(): void { if (this.hasPassword) this.#key = null }

  /** Null for `next` takes the password away. */
  async setPassword(current: string | null, next: string | null): Promise<void> {
    const key = this.key
    if (this.#inside?.type === 'password') await this.#open(this.#inside, current ?? '')
    if (next === null) return this.#save({ type: 'key', key: key.toString('hex') })
    checkPassword(next)
    const salt = randomBytes(16)
    this.#save({ type: 'password', salt: salt.toString('hex'), sealed: seal(await passwordKey(next, salt), key).toString('hex') })
  }

  async #open(inside: Extract<Inside, { type: 'password' }>, password: string): Promise<Buffer> {
    const derived = await passwordKey(String(password), Buffer.from(inside.salt, 'hex'))
    try {
      return unseal(derived, Buffer.from(inside.sealed, 'hex'))
    } catch {
      await sleep(500)
      throw new Error('That password is not right.')
    }
  }
  #save(inside: Inside): void {
    const wrapped = this.#desktop.encrypt(JSON.stringify(inside))
    replaceFile(this.#path, wrapped)
    this.#inside = inside
  }
  #hasEncryptedData(): boolean {
    return existsSync(this.#dir) && readdirSync(this.#dir).some((f) => f === 'settings.enc' || (/^(live|sandbox|demo)\.db$/.test(f) && !isPlainDatabase(join(this.#dir, f))))
  }
}
