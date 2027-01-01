import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Profile, Settings } from '@shared/types'
import { z } from 'zod'
import { plaidKeysSchema, type PlaidKeys } from './plaid-keys'
import { replaceFile, seal, subkey, unseal } from './vault'
import { DEMO_BIRTH_YEARS_AGO, DEMO_SALARY } from './demo'

const shared = z.object({ theme: z.enum(['system', 'light', 'dark']) })
const personal = z.object({
  filingStatus: z.enum(['single', 'married', 'head']),
  stateTaxRate: z.number().min(0).max(1),
  birthYear: z.number().int().min(1900).max(2200).nullable(),
  grossSalary: z.number().int().min(0).nullable(),
  retirementContributionRate: z.number().min(0).max(1)
})
type Personal = z.infer<typeof personal>
const fileSchema = z.object({ profile: z.enum(['demo', 'live']), ...shared.shape, demo: personal, live: personal, plaid: plaidKeysSchema.nullable().default(null) })
type SettingsFile = z.infer<typeof fileSchema>

/** The theme is the same everywhere. Everything about the person belongs to a profile. */
export class SettingsStore {
  readonly #path: string
  /** Where settings were before 0.2, readable by anyone. */
  readonly #oldPath: string
  readonly #key: Buffer
  #file: SettingsFile

  constructor(dataDir: string, year: number, key: Buffer) {
    this.#path = join(dataDir, 'settings.enc')
    this.#oldPath = join(dataDir, 'settings.json')
    this.#key = subkey(key, 'settings')
    const defaults: SettingsFile = {
      profile: 'demo', theme: 'system', plaid: null,
      demo: { filingStatus: 'single', stateTaxRate: 0.05, birthYear: year - DEMO_BIRTH_YEARS_AGO, grossSalary: DEMO_SALARY, retirementContributionRate: 0.06 },
      live: { filingStatus: 'single', stateTaxRate: 0.05, birthYear: null, grossSalary: null, retirementContributionRate: 0 }
    }
    this.#file = this.#read() ?? defaults
    if (existsSync(this.#oldPath)) {
      this.#write(this.#file)
      rmSync(this.#oldPath)
    }
  }

  #read(): SettingsFile | null {
    const path = existsSync(this.#path) ? this.#path : this.#oldPath
    if (!existsSync(path)) return null
    try {
      const contents = readFileSync(path)
      return fileSchema.parse(JSON.parse((path === this.#path ? unseal(this.#key, contents) : contents).toString('utf8')))
    } catch {
      // Keep the unreadable file for the owner to look at, and start with the defaults.
      renameSync(path, `${path}.broken`)
      return null
    }
  }
  #write(next: SettingsFile): void {
    replaceFile(this.#path, seal(this.#key, Buffer.from(JSON.stringify(next))))
    this.#file = next
  }

  get profile(): Profile { return this.#file.profile }
  setProfile(profile: Profile): void { this.#write({ ...this.#file, profile }) }

  get plaidKeys(): PlaidKeys | null { return this.#file.plaid }
  setPlaidKeys(plaid: PlaidKeys): void { this.#write({ ...this.#file, plaid }) }

  get person(): Personal { return this.#file.live }
  /** From a backup. Anything that does not fit is left as it was. */
  restorePerson(person: unknown): void {
    const parsed = personal.safeParse(person)
    this.#write({ ...this.#file, profile: 'live', ...(parsed.success ? { live: parsed.data } : {}) })
  }

  get(): Settings {
    return { theme: this.#file.theme, ...this.#file[this.profile] }
  }
  save(patch: Partial<Settings>): Settings {
    const { theme, ...rest } = { ...this.get(), ...patch }
    const parsed = z.object({ theme: shared.shape.theme, person: personal }).safeParse({ theme, person: rest })
    if (!parsed.success) throw new Error('One of those settings is out of range. Check the numbers and try again.')
    const person: Personal = parsed.data.person
    this.#write({ ...this.#file, theme: parsed.data.theme, [this.profile]: person })
    return this.get()
  }
}
