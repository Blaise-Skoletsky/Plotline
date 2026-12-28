import { Component, useCallback, useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { ArrowLeftRight, BadgePercent, CalendarClock, ChartNoAxesColumn, CreditCard, House, Landmark, ListFilter, PiggyBank, Receipt, Route as RouteIcon, Settings2, Target, TrendingUp, type LucideIcon } from 'lucide-react'
import { NavContext, type PageId, type Route } from './nav'
import { useApi } from './data'
import { useAutoRefresh, useRefreshState } from './refresh'
import { APP_NAME } from '@shared/brand'
import { Button, Empty } from '@ui'
import logo from './assets/logo-small.svg'
import { Home } from './pages/Home'
import { Plan } from './pages/Plan'
import { Accounts } from './pages/Accounts'
import { Transactions } from './pages/Transactions'
import { CashFlow } from './pages/CashFlow'
import { Reports } from './pages/Reports'
import { Budget } from './pages/Budget'
import { Recurring } from './pages/Recurring'
import { Goals } from './pages/Goals'
import { Investments } from './pages/Investments'
import { Debts } from './pages/Debts'
import { Taxes } from './pages/Taxes'
import { Rules } from './pages/Rules'
import { Settings } from './pages/Settings'
import { Locked } from './pages/Locked'

const pages: Record<PageId, { name: string; icon: LucideIcon; view: ComponentType }> = {
  home: { name: 'Home', icon: House, view: Home },
  plan: { name: 'Life plan', icon: RouteIcon, view: Plan },
  accounts: { name: 'Accounts', icon: Landmark, view: Accounts },
  transactions: { name: 'Transactions', icon: Receipt, view: Transactions },
  cashflow: { name: 'Cash flow', icon: ArrowLeftRight, view: CashFlow },
  reports: { name: 'Reports', icon: ChartNoAxesColumn, view: Reports },
  budget: { name: 'Budget', icon: PiggyBank, view: Budget },
  recurring: { name: 'Recurring', icon: CalendarClock, view: Recurring },
  goals: { name: 'Goals', icon: Target, view: Goals },
  investments: { name: 'Investments', icon: TrendingUp, view: Investments },
  debts: { name: 'Debts', icon: CreditCard, view: Debts },
  taxes: { name: 'Taxes', icon: BadgePercent, view: Taxes },
  rules: { name: 'Categories and rules', icon: ListFilter, view: Rules },
  settings: { name: 'Settings', icon: Settings2, view: Settings }
}
const groups: PageId[][] = [['home', 'plan'], ['accounts', 'transactions', 'cashflow', 'reports'], ['budget', 'recurring', 'goals'], ['investments', 'debts', 'taxes']]
const footer: PageId[] = ['rules', 'settings']

const isPage = (value: string): value is PageId => Object.hasOwn(pages, value)
function readHash(): Route {
  const [page = '', query = ''] = location.hash.slice(1).split('?')
  return { page: isPage(page) ? page : 'home', params: Object.fromEntries(new URLSearchParams(query)) }
}

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null }
  static getDerivedStateFromError(error: Error) { return { error } }
  override render() {
    if (!this.state.error) return this.props.children
    return <Empty title="This page stopped working" action={<Button onClick={() => this.setState({ error: null })}>Try again</Button>}>{this.state.error.message}</Empty>
  }
}

function useTheme() {
  const theme = useApi('getSettings').data?.theme ?? 'system'
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => { document.documentElement.dataset['theme'] = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
}

/** Until the data is open there is nothing to show but the way in. */
export function App() {
  const security = useApi('getSecurity').data
  if (!security) return null
  return security.state === 'open' ? <Open /> : <Locked state={security.state} />
}

function Open() {
  const [route, setRoute] = useState(readHash)
  useTheme()
  useEffect(() => {
    const read = () => setRoute(readHash())
    addEventListener('hashchange', read)
    return () => removeEventListener('hashchange', read)
  }, [])
  const go = useCallback((page: PageId, params: Record<string, string> = {}) => {
    const query = new URLSearchParams(params).toString()
    location.hash = query ? `${page}?${query}` : page
  }, [])
  const link = (id: PageId) => {
    const { name, icon: Icon } = pages[id]
    return <button key={id} type="button" aria-current={route.page === id ? 'page' : undefined} onClick={() => go(id)}><Icon size={17} strokeWidth={1.9} />{name}</button>
  }
  const View = pages[route.page].view
  const status = useApi('getStatus').data
  useAutoRefresh(status?.profile)
  const { refreshing } = useRefreshState()
  return (
    <NavContext value={{ route, go }}>
      <div className="app">
        <nav className="nav" aria-label="Pages">
          <div className="brand"><img src={logo} width={26} height={26} alt="" />{APP_NAME}</div>
          {groups.map((ids, i) => <div key={ids[0]}>{i > 0 && <div className="gap" />}{ids.map(link)}</div>)}
          <div className="foot">{footer.map(link)}{refreshing && status?.profile === 'live' && <div className="small" role="status" style={{ padding: '10px 10px 0', color: 'var(--on-petrol-2)' }}>Checking your banks</div>}{status?.profile === 'demo' && <div className="small" style={{ padding: '10px 10px 0', color: 'var(--on-petrol-2)' }}>Showing demo data</div>}</div>
        </nav>
        <main className="page" key={route.page}><Boundary><View key={JSON.stringify(route)} /></Boundary></main>
      </div>
    </NavContext>
  )
}
