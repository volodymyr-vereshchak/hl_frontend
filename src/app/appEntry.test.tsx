/**
 * Opening the app: which interface an address leads to on which device, and
 * what is shown while nobody can say who is logged in. The real router, API
 * client and session code run here; only `fetch` and the pages are stand-ins.
 */
import { act, cleanup, configure, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { browserStubs } from '@/test/fakeBackend'

vi.mock('./lazyPages', () => {
  const page = (name: string) => () => <div>{name}</div>
  return Object.fromEntries(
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
      'MobileApp',
      'NightConsumptionPage',
      'OverviewPage',
      'MobileLoginPage',
    ].map((name) => [name, page(name)]),
  )
})
const PHONE =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36'
const LAPTOP =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const signedIn = async () => json({ username: 'op', role: 'viewer' })
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()

// Every test imports the whole shell anew, which is slow next to other files.
vi.setConfig({ testTimeout: 20_000 })
// The same for the screen to appear: a busy machine took over the default second.
configure({ asyncUtilTimeout: 5_000 })

beforeAll(browserStubs)
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  fetchMock.mockReset().mockImplementation(signedIn)
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** A fresh page load: the router reads the address when its module runs. */
async function load(url: string, userAgent: string) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  window.history.replaceState(null, '', url)
  vi.resetModules()
  const { AppProviders } = await import('./providers')
  const { App } = await import('./App')
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  )
}
const address = () => window.location.pathname + window.location.search

describe('the interface an address opens', () => {
  it.each([
    ['/', '/m/overview'],
    ['/overview', '/m/overview'],
    ['/archive/daily', '/m/archive/daily'],
    ['/?archiveType=hourly&lineId=5', '/m/archive/hourly?line=5'],
  ])('phone: %s -> %s', async (from, to) => {
    await load(from, PHONE)
    expect(await screen.findByText('MobileApp')).toBeInTheDocument()
    expect(address()).toBe(to)
  })

  it('phone that chose the full version stays on it', async () => {
    localStorage.setItem('hlv-ui-version', 'desktop')
    await load('/', PHONE)
    expect(await screen.findByText('OverviewPage')).toBeInTheDocument()
    expect(address()).toBe('/overview')
  })

  it('touch laptop with a narrow window stays on the desktop, in its last screen', async () => {
    localStorage.setItem('hlv-last-route', '/reports/accidents')
    vi.stubGlobal('innerWidth', 360)
    vi.stubGlobal('ontouchstart', null)
    await load('/', LAPTOP)
    expect(await screen.findByText('AccidentsPage')).toBeInTheDocument()
  })

  it('computer that visited /m comes back to its own last screen', async () => {
    localStorage.setItem('hlv-last-route', '/flow-calc')
    await load('/m/archive/daily', LAPTOP)
    await screen.findByText('MobileApp')
    expect(localStorage.getItem('hlv-last-route')).toBe('/flow-calc')
    cleanup()
    await load('/', LAPTOP)
    expect(await screen.findByText('FlowCalcPage')).toBeInTheDocument()
  })

  it('computer keeps the period of a drill-down link', async () => {
    const link =
      '/archive/hourly?fromDate=2026-12-01+07%3A00%3A00&toDate=2026-12-02+06%3A00%3A00&filter=1'
    await load(link, LAPTOP)
    expect(await screen.findByText('ArchivePage')).toBeInTheDocument()
    expect(address()).toBe(link)
  })
})

/** Lets the API client go through its attempts, pauses included. */
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

describe.each([
  ['desktop', LAPTOP, '/overview', 'OverviewPage'],
  ['phone', PHONE, '/m/overview', 'MobileApp'],
])('session check on a %s', (_name, ua, url, app) => {
  // Faked after the modules are loaded, so that imports are not held up.
  const start = async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await load(url, ua)
  }

  it.each([
    [
      'no network',
      () => Promise.reject(new TypeError('Failed to fetch')),
      'Немає звʼязку із сервером',
    ],
    ['a 502', async () => new Response('<html>', { status: 502 }), 'Помилка завантаження даних'],
  ])('%s: says so, and opens the app on retry', async (_what, failure, title) => {
    fetchMock.mockImplementation(failure)
    await start()
    await pass(10_000)
    expect(screen.getByText(title)).toBeInTheDocument()
    expect(document.querySelector('input[type=password]')).toBeNull()
    expect(screen.queryByText('MobileLoginPage')).toBeNull()

    fetchMock.mockImplementation(signedIn)
    act(() => screen.getByRole('button', { name: 'Повторити' }).click())
    await pass(1_000)
    vi.useRealTimers()
    expect(await screen.findByText(app)).toBeInTheDocument()
  })

  it('a server that never answers ends in the same message', async () => {
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) =>
          init!.signal!.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          ),
        ),
    )
    await start()
    await pass(45_000)
    expect(screen.getByText('Немає звʼязку із сервером')).toBeInTheDocument()
  })

  it('a 401 leads to the login form', async () => {
    fetchMock.mockImplementation(async () => json({ detail: 'Not authenticated' }, 401))
    await load(url, ua)
    await waitFor(() =>
      expect(
        ua === PHONE
          ? screen.queryByText('MobileLoginPage')
          : document.querySelector('input[type=password]'),
      ).toBeInTheDocument(),
    )
    expect(screen.queryByText('Повторити')).toBeNull()
  })
})

it('a session lost later clears the cache and leads to the login form', async () => {
  await load('/m/overview', PHONE)
  await screen.findByText('MobileApp')
  const { queryClient } = await import('@/lib/queryClient')
  const { api } = await import('@/lib/apiClient')
  queryClient.setQueryData(['overview', 1], { secret: true })
  fetchMock.mockImplementation(async () => json({ detail: 'expired' }, 401))
  await act(() => api.get('/daily/').catch(() => {}))
  expect(await screen.findByText('MobileLoginPage')).toBeInTheDocument()
  expect(queryClient.getQueryData(['overview', 1])).toBeUndefined()
})
