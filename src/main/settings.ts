import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Profile, Settings } from '@shared/types'
import { z } from 'zod'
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
const fileSchema = z.object({ profile: z.enum(['demo', 'live']), ...shared.shape, demo: personal, live: personal })
type SettingsFile = z.infer<typeof fileSchema>

/** The theme is the same everywhere. Everything about the person belongs to a profile. */
export class SettingsStore {
  readonly #path: string
  #file: SettingsFile

  constructor(dataDir: string, year: number) {
    this.#path = join(dataDir, 'settings.json')
    const defaults: SettingsFile = {
      profile: 'demo', theme: 'system',
      demo: { filingStatus: 'single', stateTaxRate: 0.05, birthYear: year - DEMO_BIRTH_YEARS_AGO, grossSalary: DEMO_SALARY, retirementContributionRate: 0.06 },
      live: { filingStatus: 'single', stateTaxRate: 0.05, birthYear: null, grossSalary: null, retirementContributionRate: 0 }
    }
    this.#file = this.#read() ?? defaults
  }

  #read(): SettingsFile | null {
    if (!existsSync(this.#path)) return null
    try {
      return fileSchema.parse(JSON.parse(readFileSync(this.#path, 'utf8')))
    } catch {
      // Keep the unreadable file for the owner to look at, and start with the defaults.
      renameSync(this.#path, `${this.#path}.broken`)
      return null
    }
  }
  #write(next: SettingsFile): void {
    writeFileSync(`${this.#path}.tmp`, JSON.stringify(next, null, 2))
    renameSync(`${this.#path}.tmp`, this.#path)
    this.#file = next
  }

  get profile(): Profile { return this.#file.profile }
  setProfile(profile: Profile): void { this.#write({ ...this.#file, profile }) }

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
