import { existsSync, readFileSync } from 'node:fs'

export interface PlaidKeys { clientId: string; secret: string; environment: 'sandbox' | 'production' }

/** The keys from the first file that has them, or null. Nothing here may be logged or put in an error. */
export function readPlaidKeys(files: string[]): PlaidKeys | null {
  for (const file of files) {
    if (!existsSync(file)) continue
    const values = new Map(readFileSync(file, 'utf8').split(/\r?\n/).flatMap((line) => {
      const match = /^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line)
      return match ? [[match[1]!, match[2]!.replace(/^(["'])(.*)\1$/, '$2')] as const] : []
    }))
    const clientId = values.get('PLAID_CLIENT_ID')
    const secret = values.get('PLAID_SECRET')
    if (clientId && secret) return { clientId, secret, environment: values.get('PLAID_ENV') === 'production' ? 'production' : 'sandbox' }
  }
  return null
}
