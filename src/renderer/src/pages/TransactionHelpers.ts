import { useEffect, useState } from 'react'
import type { Cents } from '@shared/types'
import { moneyExact } from '../format'

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** Money in gets a plus sign. Money out is the usual case, so it is written plain. */
export const flowText = (cents: Cents) => cents > 0 ? `+${moneyExact(cents)}` : moneyExact(Math.abs(cents))

export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => { const timer = setTimeout(() => setSettled(value), ms); return () => clearTimeout(timer) }, [value, ms])
  return settled
}
