import { QueryClient, useMutation, useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { ApiClient, ApiInput, ApiMethod, ApiOutput, ApiResult } from '@shared/types'

declare global {
  interface Window { desktop: { call(method: string, input: unknown[]): Promise<ApiResult> } }
}

async function call(method: string, input: unknown[]): Promise<unknown> {
  const result = await window.desktop.call(method, input)
  if (!result.ok) throw new Error(result.message)
  return result.value
}

/** `api.listAccounts()` runs the method of the same name in the main process. */
export const api = new Proxy({} as ApiClient, {
  get: (_target, method) => (...input: unknown[]) => call(String(method), input)
})

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnWindowFocus: false, placeholderData: (previous: unknown) => previous } }
})

/** Reads: `const accounts = useApi('listAccounts')`. Refetches after every change. */
export function useApi<M extends ApiMethod>(method: M, ...input: ApiInput<M>): UseQueryResult<ApiOutput<M>, Error> {
  return useQuery<ApiOutput<M>, Error>({
    queryKey: [method, ...input],
    queryFn: () => call(method, input) as Promise<ApiOutput<M>>
  })
}

/** Changes: `const save = useChange('saveGoal'); save.mutate([draft])`. Everything on screen refreshes after. */
export function useChange<M extends ApiMethod>(method: M) {
  return useMutation<ApiOutput<M>, Error, ApiInput<M>>({
    mutationFn: (input) => call(method, input) as Promise<ApiOutput<M>>,
    onSuccess: () => queryClient.invalidateQueries()
  })
}
