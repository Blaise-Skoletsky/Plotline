import { createContext, use } from 'react'

export type PageId = 'home' | 'plan' | 'accounts' | 'transactions' | 'cashflow' | 'reports' | 'budget' | 'recurring' | 'goals' | 'investments' | 'debts' | 'taxes' | 'rules' | 'settings'

/** A page may be opened with a starting filter, for example transactions in one category. */
export interface Route { page: PageId; params: Record<string, string> }
export type Go = (page: PageId, params?: Record<string, string>) => void

export const NavContext = createContext<{ route: Route; go: Go }>({ route: { page: 'home', params: {} }, go: () => {} })
export const useNav = () => use(NavContext)
