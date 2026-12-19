/**
 * Logging out, or losing the session, deep inside the phone interface: the next
 * user must not get back to anything of the previous one. Real app, router and
 * browser history; only the session and the server's answers are stand-ins.
 */
import { useSyncExternalStore, type ComponentType, type ReactNode } from 'react'
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const session = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const store = {
    user: null as { username: string; role: string } | null,
    set(name: string | null) {
      store.user = name ? { username: name, role: 'viewer' } : null
      listeners.forEach((f) => f())
    },
    subscribe(f: () => void) {
      listeners.add(f)
      return () => void listeners.delete(f)
    },
  }
  return store
})
vi.mock('@/features/auth/UserContext', () => ({
  UserProvider: ({ children }: { children: ReactNode }) => children,
  useUser: () => ({
    user: useSyncExternalStore(session.subscribe, () => session.user),
    loading: false,
    serverError: null,
    sessionNotice: null,
    logout: async () => session.set(null),
  }),
}))
/** The phone interface of the current page load: a mock outlives `resetModules`. */
const loaded = vi.hoisted(() => ({ MobileApp: null as ComponentType | null }))
vi.mock('./lazyPages', () => {
  const page = () => <div>other page</div>
  return {
    ...Object.fromEntries(
      [
        'AccidentsPage',
        'AdminPage',
        'ArchivePage',
        'GrsModelPage',
        'WeatherPage',
        'WeatherPointsPage',
        'EnterprisePollPage',
        'FhpComparisonPage',
        'FlowCalcPage',
        'GrsTrendsPage',
        'LineComparisonPage',
        'NightConsumptionPage',
        'OverviewPage',
      ].map((n) => [n, page]),
    ),
    MobileApp: () => loaded.MobileApp && <loaded.MobileApp />,
    MobileLoginPage: () => <div>login</div>,
  }
})
vi.setConfig({ testTimeout: 30_000 })
// The whole app is loaded anew by every test, which is slow on a busy machine.
configure({ asyncUtilTimeout: 5_000 })

const LINE = {
  kind: 'physical',
  name: 'Нитка 1',
  meter: false,
  is_high_pressure: false,
  pressure_unit: 'кгс/см²',
  dp_unit: 'кгс/м²',
}

beforeAll(async () => (await import('@/test/fakeBackend')).browserStubs())
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 16, 13, 30) })
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  session.user = { username: 'first', role: 'viewer' }
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** A page load at the current address: the modules, the router among them, run anew. */
async function boot() {
  vi.resetModules()
  const { fakeBackend, hoursUpTo } = await import('@/test/fakeBackend')
  const { db } = fakeBackend()
  db.lastPeriod = '2026-12-16T12:00:00'
  db.lines = [{ id: 1, lumg_id: 10, gas_volume_calc_id: 100, ...LINE } as never]
  db.hourly = hoursUpTo(1, '2026-12-16T12', 72, () => ({ volume: 100, pressure: 5 }))
  db.daily = [{ line_id: 1, period: '2026-12-14', volume: 100, pressure: 5 }]
  db.alarms = ['2026-12-14T09:10:00']
  loaded.MobileApp = (await import('@/features/mobile/MobileApp')).MobileApp
  const { AppProviders } = await import('./providers')
  const { App } = await import('./App')
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  )
  return db
}

/** Opens `address` in a tab that was on another site's page before. */
async function open(address: string) {
  window.history.pushState({ outside: true }, '', '/outside')
  window.history.pushState(null, '', address)
  return boot()
}

const at = (path: string) => waitFor(() => expect(window.location.pathname).toBe(path))
const tap = async (name: RegExp | string) =>
  userEvent.click(await screen.findByRole('button', { name }))
const inSheet = async (name: RegExp) =>
  userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }))

const DAILY = '/m/archive/daily?line=1&from=2026-12-01&to=2026-12-15'

/** Day, its sheet, the hours, an hour's sheet, its alarms, the menu: six entries. */
async function goDeep() {
  const db = await open(DAILY)
  await tap(/^14\.12/)
  await inSheet(/^Об.єм/)
  await at('/m/archive/hourly')
  await tap(/^09:00/)
  await inSheet(/^Аварії/)
  await at('/m/archive/sys')
  await tap('Меню')
  await screen.findByRole('dialog')
  return db
}

/** The next user logs in, sees the overview, and Back leaves what is the app's. */
async function nothingLeft() {
  await at('/m/overview')
  expect(await screen.findByText('login')).toBeInTheDocument()
  act(() => session.set('second'))
  await waitFor(() => expect(screen.queryByText('login')).toBeNull())
  expect(window.location.pathname + window.location.search).toBe('/m/overview')
  expect(window.history.state.usr ?? null).toBeNull()
  act(() => window.history.back())
  await waitFor(() => expect(window.history.state).toMatchObject({ outside: true }))
}

describe('Back for the next user', () => {
  it('after a logout from the menu over the alarms of an hour', async () => {
    await goDeep()
    expect(window.history.state.idx).toBe(5)
    await inSheet(/^Вийти/)
    await nothingLeft()
  })

  it('after a session lost in the same place', async () => {
    await goDeep()
    act(() => session.set(null))
    await nothingLeft()
  })

  it('after a logout once the line has gone from under its list', async () => {
    const db = await goDeep()
    db.lines = []
    const { queryClient } = await import('@/lib/queryClient')
    const { TOPOLOGY_KEYS } = await import('@/lib/topologyKeys')
    await act(() => queryClient.invalidateQueries({ queryKey: TOPOLOGY_KEYS.tree }))
    await at('/m/archive/hourly')
    await waitFor(() => expect(window.history.state.idx).toBe(4))
    act(() => session.set(null))
    await nothingLeft()
  })

  it('after a session that ended while the page was closed', async () => {
    await goDeep()
    cleanup()
    session.user = null
    await boot()
    await nothingLeft()
  })

  it('after a list opened by its address, with the archive put underneath', async () => {
    await open('/m/archive/sys?line=1&from=2026-12-14&to=2026-12-14')
    await screen.findByRole('button', { name: /^Назад до/ })
    expect(window.history.state.idx).toBe(1)
    act(() => session.set(null))
    await nothingLeft()
  })

  it('never steps out of the app, even if the trail is longer than the history', async () => {
    const trail = [{ screen: 'daily', at: '2026-12-14' }, { screen: 'hourly' }]
    window.history.pushState({ outside: true }, '', '/outside')
    window.history.pushState({ usr: { trail }, key: 'k', idx: 0 }, '', DAILY)
    await boot()
    await screen.findByRole('button', { name: /Підсумок$/ })
    act(() => session.set(null))
    await nothingLeft()
  })
})

it('a link opened while logged out still leads where it says', async () => {
  session.user = null
  await open(DAILY)
  expect(await screen.findByText('login')).toBeInTheDocument()
  act(() => session.set('second'))
  expect(await screen.findByRole('button', { name: /Підсумок$/ })).toBeInTheDocument()
  expect(window.location.pathname + window.location.search).toBe(DAILY)
})
