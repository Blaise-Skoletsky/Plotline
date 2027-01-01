import { existsSync, readFileSync } from 'node:fs'
import { z } from 'zod'

export const plaidKeysSchema = z.object({ clientId: z.string().min(1), secret: z.string().min(1), environment: z.enum(['sandbox', 'production']) })
export type PlaidKeys = z.infer<typeof plaidKeysSchema>

/** The keys in a plain text .env, where versions before 0.4 kept them, or null. Nothing here may be logged or put in an error. */
export function readKeysFile(file: string): PlaidKeys | null {
  if (!existsSync(file)) return null
  const values = new Map(readFileSync(file, 'utf8').split(/\r?\n/).flatMap((line) => {
    const match = /^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line)
    return match ? [[match[1]!, match[2]!.replace(/^(["'])(.*)\1$/, '$2')] as const] : []
  }))
  const clientId = values.get('PLAID_CLIENT_ID')
  const secret = values.get('PLAID_SECRET')
  return clientId && secret ? { clientId, secret, environment: values.get('PLAID_ENV') === 'production' ? 'production' : 'sandbox' } : null
}
