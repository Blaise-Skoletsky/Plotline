import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type { Plan } from '@shared/plan'
import { api, queryClient } from '../../data'
import { keepNamesTrue } from './eventSpecs'

const SAVE_AFTER = 600
const SAME_EDIT_WITHIN = 1_000
const MAX_UNDO = 100

interface History { past: Plan[]; now: Plan; future: Plan[]; edit: { key: string; at: number } | null }
type Action = { type: 'change'; make: (plan: Plan) => Plan; key: string | null; at: number } | { type: 'undo' } | { type: 'redo' }

function reduce(h: History, action: Action): History {
  switch (action.type) {
    case 'change': {
      const now = action.make(h.now)
      if (now === h.now) return h
      const continues = action.key !== null && h.edit?.key === action.key && action.at - h.edit.at < SAME_EDIT_WITHIN
      return { past: continues ? h.past : [...h.past, h.now].slice(-MAX_UNDO), now, future: [], edit: action.key === null ? null : { key: action.key, at: action.at } }
    }
    case 'undo': { const last = h.past.at(-1); return last ? { past: h.past.slice(0, -1), now: last, future: [h.now, ...h.future], edit: null } : h }
    case 'redo': { const [next, ...rest] = h.future; return next ? { past: [...h.past, h.now], now: next, future: rest, edit: null } : h }
  }
}

/** The saved list is updated first, so a page opened right after a change sees it. */
export async function storePlan(plan: Plan): Promise<void> {
  queryClient.setQueryData<Plan[]>(['listPlans'], (plans = []) => plans.some((p) => p.id === plan.id) ? plans.map((p) => (p.id === plan.id ? plan : p)) : [...plans, plan])
  await api.savePlan(plan)
  void queryClient.invalidateQueries()
}

/**
 * `change(make, key)` edits the plan at once and saves it after a pause. Edits with the same key in a row,
 * such as the steps of one drag, undo together.
 */
export function usePlanEditor(opened: Plan) {
  const [history, dispatch] = useReducer(reduce, opened, (now): History => ({ past: [], now, future: [], edit: null }))
  const [error, setError] = useState<Error | null>(null)
  const stored = useRef<Plan | null>(opened)
  const latest = useRef(opened)
  latest.current = history.now

  const save = useCallback(() => {
    const plan = latest.current
    if (plan === stored.current) return
    stored.current = plan
    storePlan(plan).then(() => setError(null), (e: unknown) => { stored.current = null; setError(e instanceof Error ? e : new Error(String(e))) })
  }, [])

  useEffect(() => {
    const timer = setTimeout(save, SAVE_AFTER)
    return () => clearTimeout(timer)
  }, [history.now, save])
  useEffect(() => {
    addEventListener('beforeunload', save)
    return () => { removeEventListener('beforeunload', save); save() }
  }, [save])

  const change = useCallback((make: (plan: Plan) => Plan, key: string | null = null) => dispatch({ type: 'change', make: (p) => keepNamesTrue(p, make(p)), key, at: performance.now() }), [])
  const undo = useCallback(() => dispatch({ type: 'undo' }), [])
  const redo = useCallback(() => dispatch({ type: 'redo' }), [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return
      const typing = e.target instanceof HTMLInputElement && e.target.type !== 'range' && e.target.type !== 'checkbox'
      if (typing) return
      e.preventDefault()
      dispatch({ type: e.shiftKey ? 'redo' : 'undo' })
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  return { plan: history.now, change, undo, redo, canUndo: history.past.length > 0, canRedo: history.future.length > 0, error }
}
export type Change = ReturnType<typeof usePlanEditor>['change']
