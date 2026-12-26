/**
 * Logging in after the session ran out inside the phone interface: the same
 * person goes on at the same address, anybody else starts from the overview.
 * Real app, router, history, session and login form; `fetch` is the server.
 */
import type { ComponentType } from 'react'
import { act, cleanup, configure, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/** Of the current page load: a mock outlives `resetModules`. */
const loaded = vi.hoisted(() => ({
  Login: null as ComponentType | null,
  logout: null as (() => Promise<void>) | null,
  /** Every address the phone interface was drawn at. */
  drawn: [] as string[],
}))
vi.mock('./lazyPages', () => {
  const page = () => <div>desktop page</div>
  const names = [
    'AccidentsPage', 'AdminPage', 'ArchivePage', 'GrsModelPage', 'WeatherPage', 'WeatherPointsPage',
    'EnterprisePollPage', 'FhpComparisonPage', 'FlowCalcPage', 'GrsTrendsPage', 'LineComparisonPage',
    'NightConsumptionPage', 'OverviewPage',
  ]
  return {
    ...Object.fromEntries(names.map((n) => [n, page])),
    MobileApp: () => {
      loaded.drawn.push(window.location.pathname + window.location.search)
      return <div>phone screen</div>
    },
    MobileLoginPage: () => loaded.Login && <loaded.Login />,
  }
})
vi.setConfig({ testTimeout: 30_000 })
configure({ asyncUtilTimeout: 5_000 })

const ALARMS = '/m/alarms?period=24h&scope=mine&open=all'
const NOTICE = 'Увійдіть знову'
/** Who the session cookie belongs to; null when it is gone or has run out. */
let cookie: string | null
/** The header by which the server names a session it ended on purpose. */
let ended: string | null

const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers })
const server = async (url: string, init?: RequestInit) => {
  if (url.endsWith('/auth/login')) cookie = JSON.parse(String(init?.body)).username
  if (url.endsWith('/auth/logout')) {
    cookie = null
    return json(true)
  }
  if (cookie) return json({ username: cookie, role: 'viewer' })
  return json({ detail: 'no' }, 401, ended ? { 'X-Session-Ended': ended } : {})
}

beforeAll(async () => (await import('@/test/fakeBackend')).browserStubs())
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  cookie = 'first'
  ended = null
  loaded.drawn = []
  vi.stubGlobal('fetch', vi.fn(server))
})
afterEach(() => {
  cleanup()
  delete window.HLViewerApp
  vi.unstubAllGlobals()
})

async function boot() {
  cleanup()
  vi.resetModules()
  loaded.Login = (await import('@/features/mobile/MobileLoginPage')).MobileLoginPage
  const { useUser } = await import('@/features/auth/UserContext')
  const { AppProviders } = await import('./providers')
  const { App } = await import('./App')
  const Session = () => {
    loaded.logout = useUser().logout
    return null
  }
  render(
    <AppProviders>
      <Session />
      <App />
    </AppProviders>,
  )
}
/** The address on top of the overview, as `putUnder` leaves it. */
async function open(address: string, idx = 1) {
  window.history.pushState({ outside: true }, '', '/outside')
  if (idx) window.history.pushState({ usr: null, key: 'under', idx: 0 }, '', '/m/overview')
  const usr = idx ? { trail: [{ screen: 'overview' }] } : null
  window.history.pushState({ usr, key: 'top', idx }, '', address)
  await boot()
}
/** Any request finds the session gone. */
async function expire() {
  cookie = null
  const { api } = await import('@/lib/apiClient')
  await act(() => api.get('/anything').catch(() => {}))
}
async function logIn(name: string) {
  await userEvent.type(await screen.findByLabelText('Логін'), name)
  await userEvent.type(screen.getByLabelText('Пароль'), 'x')
  loaded.drawn = []
  await userEvent.click(screen.getByRole('button', { name: 'Увійти' }))
}
const where = () => window.location.pathname + window.location.search
const inside = () => screen.findByText('phone screen')

describe('a session that ran out', () => {
  it('returns the same person to the same address, with the way back', async () => {
    await open(ALARMS)
    await inside()
    await expire()
    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
    expect(where()).toBe(ALARMS)
    await logIn('first')
    await inside()
    expect(where()).toBe(ALARMS)
    expect(window.history.state.usr.trail).toHaveLength(1)
  })

  it('takes anybody else to the overview, never drawing the address', async () => {
    await open(ALARMS)
    await inside()
    await expire()
    await logIn('second')
    await inside()
    expect(where()).toBe('/m/overview')
    expect(new Set(loaded.drawn)).toEqual(new Set(['/m/overview']))
    act(() => window.history.back())
    await waitFor(() => expect(window.history.state).toMatchObject({ outside: true }))
  })

  it('does the same when it ran out while the page was closed', async () => {
    await open(ALARMS)
    await inside()
    cookie = null
    await boot()
    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
    await logIn('first')
    await inside()
    expect(where()).toBe(ALARMS)
    cookie = null
    await boot()
    await logIn('second')
    await inside()
    expect(where()).toBe('/m/overview')
  })

  it('forgets the one before once somebody else is in', async () => {
    await open(ALARMS)
    await inside()
    await expire()
    await logIn('second')
    await inside()
    await expire()
    await logIn('second')
    await inside()
    expect(where()).toBe('/m/overview')
    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  it('says what it means for the notifications in the app only', async () => {
    await open(ALARMS)
    await inside()
    await expire()
    await screen.findByText(NOTICE)
    expect(screen.queryByText(/повідомлення про аварії не приходять/)).toBeNull()
    window.HLViewerApp = {}
    await boot()
    await screen.findByText(/Сеанс завершився. Без входу повідомлення про аварії не приходять/)
  })
})

describe('other ways out', () => {
  it('a logout leads to the overview and is no expiry', async () => {
    await open(ALARMS)
    await inside()
    await act(() => loaded.logout!())
    await waitFor(() => expect(where()).toBe('/m/overview'))
    await screen.findByLabelText('Логін')
    expect(screen.queryByText(NOTICE)).toBeNull()
    await boot()
    await screen.findByLabelText('Логін')
    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  it('so does a session the server ended on purpose', async () => {
    await open(ALARMS)
    await inside()
    ended = 'perms-changed'
    await expire()
    await waitFor(() => expect(where()).toBe('/m/overview'))
    await screen.findByText(/^Ваші права доступу змінив/)
    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  it('an address opened with nobody here before still works, without the notice', async () => {
    cookie = null
    await open(ALARMS, 0)
    await screen.findByLabelText('Логін')
    expect(screen.queryByText(NOTICE)).toBeNull()
    await logIn('second')
    await inside()
    expect(where()).toBe(ALARMS)
  })

  it('no parameter of the address leads anywhere else', async () => {
    const odd = '/m/alarms?next=https://evil.example&returnTo=//evil.example'
    await open(odd)
    await inside()
    await expire()
    await logIn('first')
    await inside()
    expect(where()).toBe(odd)
  })

  it('the desktop keeps its address and its login for anybody', async () => {
    await open('/overview', 0)
    await screen.findByText('desktop page')
    await expire()
    await screen.findByLabelText(/Логін/)
    expect(screen.queryByText(NOTICE)).toBeNull()
    await userEvent.type(screen.getByLabelText(/Логін/), 'second')
    await userEvent.type(screen.getByLabelText(/Пароль/), 'x')
    await userEvent.click(screen.getByRole('button', { name: 'Увійти' }))
    await screen.findByText('desktop page')
    expect(where()).toBe('/overview')
  })
})

describe('at the wrong moment', () => {
  it('a wrong password keeps the notice, the address and whose it is', async () => {
    await open(ALARMS)
    await inside()
    await expire()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) =>
        url.endsWith('/auth/login') ? json({ detail: 'Невірний пароль' }, 401) : server(url, init),
      ),
    )
    await logIn('second')
    await screen.findByText('Невірний пароль')
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
    expect(where()).toBe(ALARMS)
    vi.stubGlobal('fetch', vi.fn(server))
    await userEvent.clear(screen.getByLabelText('Логін'))
    await logIn('first')
    await inside()
    expect(where()).toBe(ALARMS)
  })

  it('several refusals at once are one expiry of the same person', async () => {
    await open(ALARMS)
    await inside()
    cookie = null
    const { api } = await import('@/lib/apiClient')
    await act(() => Promise.all(['/a', '/b', '/c'].map((p) => api.get(p).catch(() => {}))))
    await screen.findByText(NOTICE)
    await logIn('first')
    await inside()
    expect(where()).toBe(ALARMS)
  })

  it('after a logout in another tab this one goes to the overview too, without the notice', async () => {
    await open(ALARMS)
    await inside()
    localStorage.removeItem('hlv-session-user')
    await expire()
    await waitFor(() => expect(where()).toBe('/m/overview'))
    await screen.findByLabelText('Логін')
    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  it('no answer from the server is no expiry', async () => {
    await open(ALARMS)
    await inside()
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 502)))
    await boot()
    await waitFor(() => expect(screen.queryByText('phone screen')).toBeNull())
    expect(screen.queryByLabelText('Логін')).toBeNull()
    expect(where()).toBe(ALARMS)
  }, 40_000)

  it('leaves nobody else a screen of the first person, however deep the history', async () => {
    window.history.pushState({ outside: true }, '', '/outside')
    const trail = [{ screen: 'overview' }, { screen: 'alarms' }, { screen: 'alarmCases' }]
    const visited = ['/m/overview', '/m/alarms', '/m/alarms/line?type=5&line=1', '/m/archive/sys?line=1']
    visited.forEach((address, idx) =>
      window.history.pushState({ usr: { trail: trail.slice(0, idx) }, key: `k${idx}`, idx }, '', address),
    )
    const usr = { trail, sheet: { k: 'menu' } }
    window.history.pushState({ usr, key: 'sheet', idx: 4 }, '', visited[3])
    await boot()
    await inside()
    await expire()
    await logIn('second')
    await inside()
    expect(where()).toBe('/m/overview')
    expect(new Set(loaded.drawn)).toEqual(new Set(['/m/overview']))
    act(() => window.history.back())
    await waitFor(() => expect(window.history.state).toMatchObject({ outside: true }))
  })
})
