import { useEffect, useRef } from 'react'
import { useMutation, useMutationState } from '@tanstack/react-query'
import type { Profile } from '@shared/types'
import { api, queryClient } from './data'

const MINUTE = 60_000
/** Plaid checks most banks a few times a day, so asking more often finds nothing new. */
const EVERY = 3 * 60 * MINUTE
const AFTER_TROUBLE = 15 * MINUTE

/** Refreshes when the app opens, unlocks or changes data, then every few hours. The clock is checked each minute, so waking the computer counts too. */
export function useAutoRefresh(profile: Profile | undefined): void {
  const { mutate } = useMutation({
    mutationKey: ['sync'],
    mutationFn: async () => {
      await api.sync()
      return (await api.listConnections()).some((c) => c.status.type === 'error')
    },
    onSettled: () => queryClient.invalidateQueries()
  })
  const next = useRef(0)
  useEffect(() => {
    if (!profile) return
    const refresh = () => {
      next.current = Date.now() + EVERY
      mutate(undefined, { onSettled: (trouble, error) => { if (trouble || error) next.current = Date.now() + AFTER_TROUBLE } })
    }
    refresh()
    const timer = setInterval(() => { if (Date.now() >= next.current) refresh() }, MINUTE)
    return () => clearInterval(timer)
  }, [profile, mutate])
}

/** Whether a refresh is running, and why the last one could not start at all. */
export function useRefreshState(): { refreshing: boolean; error: Error | null } {
  const last = useMutationState({ filters: { mutationKey: ['sync'] }, select: (m) => m.state }).at(-1)
  return { refreshing: last?.status === 'pending', error: last?.status === 'error' ? last.error : null }
}
