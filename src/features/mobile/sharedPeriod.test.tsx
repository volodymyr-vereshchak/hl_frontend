/**
 * One period for both archives, pages of the list, and the chart on the whole
 * screen. Over the in-memory backend, with the real router and history.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays } from '@/domain/commercialDay'
import { LanguageProvider } from '@/locales/LanguageContext'
import { useSelectionStore, type LineMeta } from '@/store/selectionStore'
import { browserStubs, fakeBackend, hoursUpTo } from '@/test/fakeBackend'
// The page loads the chart when it is first shown, and on a busy machine that
// took longer than a test waits. Loaded here, it is at hand by then.
import './ArchiveChart'
import { MobileApp } from './MobileApp'
import { useMobileStore } from './mobileStore'

vi.mock('@/features/auth/UserContext', () => ({
  useUser: () => ({ user: { username: 'op', role: 'viewer' }, logout: vi.fn() }),
}))
vi.setConfig({ testTimeout: 20_000 })

const LOW: LineMeta = {
  kind: 'physical',
  name: 'Нитка 1',
  meter: false,
  is_high_pressure: false,
  pressure_unit: 'кгс/см²',
  dp_unit: 'кгс/м²',
}

let back: ReturnType<typeof fakeBackend>

/** Every day from `from` to `to`. */
function days(lineId: number, from: string, to: string) {
  const out = []
  for (let d = from; d <= to; d = addDays(d, 1))
    out.push({ line_id: lineId, period: d, volume: 2400, pressure: 5 })
  return out
}

beforeAll(browserStubs)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 16, 13, 30) })
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  useMobileStore.setState(useMobileStore.getInitialState(), true)
  useSelectionStore.setState({ branchId: 1, lineId: null, lineMeta: null, groupSel: null })
  back = fakeBackend()
  back.db.lastPeriod = '2026-12-16T12:00:00'
  back.db.lines = [
    { id: 1, lumg_id: 10, gas_volume_calc_id: 100, ...LOW } as never,
    { id: 2, lumg_id: 10, gas_volume_calc_id: 100, ...LOW, name: 'Нитка 2' } as never,
  ]
  back.db.hourly = hoursUpTo(1, '2026-12-16T12', 24 * 20, () => ({ volume: 100, pressure: 5 }))
  back.db.daily = [...days(1, '2026-10-01', '2026-12-15'), ...days(2, '2026-10-01', '2026-12-15')]
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function open(path: string, id = 1) {
  useSelectionStore.getState().selectLine(id, id === 2 ? { ...LOW, name: 'Нитка 2' } : LOW)
  const router = createMemoryRouter(
    [
      { path: '/m/*', element: <MobileApp /> },
      { path: '*', element: <div>desktop</div> },
    ],
    { initialEntries: [path] },
  )
  render(
    <MantineProvider>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <LanguageProvider>
          <RouterProvider router={router} />
        </LanguageProvider>
      </QueryClientProvider>
    </MantineProvider>,
  )
  return router
}

const query = (r: ReturnType<typeof open>) =>
  Object.fromEntries(new URLSearchParams(r.state.location.search))
const summary = () => screen.findByRole('button', { name: /Підсумок$/ })
const tab = (name: string) => userEvent.click(screen.getByRole('button', { name }))

describe('one period for both archives', () => {
  it('takes the whole daily period to the hours, however long', async () => {
    const r = open('/m/archive/daily?line=1&from=2025-02-01&to=2026-04-30')
    await screen.findByRole('button', { name: /01\.02\.25 – 30\.04\.26/ })
    await tab('Годинний')
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/archive/hourly'))
    expect(query(r)).toMatchObject({ from: '2025-02-01', to: '2026-04-30' })
  })

  it('takes a preset as a preset', async () => {
    const r = open('/m/archive/daily?line=1')
    await summary()
    await tab('Годинний')
    await waitFor(() => expect(query(r).period).toBe('month'))
    expect(query(r).from).toBeUndefined()
  })

  it('brings hours back to the daily archive only when they are more than one day', async () => {
    useMobileStore.getState().setPeriod('daily', { from: '2026-11-01', to: '2026-11-30' })
    const r = open('/m/archive/hourly?line=1&from=2026-12-10&to=2026-12-10')
    await summary()
    await tab('Добовий')
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/archive/daily'))
    expect(query(r)).toMatchObject({ from: '2026-11-01', to: '2026-11-30' })

    await summary()
    await act(() => r.navigate('/m/archive/hourly?line=1&from=2026-12-08&to=2026-12-14'))
    await summary()
    await tab('Добовий')
    await waitFor(() => expect(query(r)).toMatchObject({ from: '2026-12-08', to: '2026-12-14' }))
  })

  it('opens one gas day from a day row, and Back returns to the daily period', async () => {
    const r = open('/m/archive/daily?line=1&from=2026-12-01&to=2026-12-15')
    await summary()
    await userEvent.click(screen.getByRole('button', { name: /^14\.12/ }))
    await userEvent.click(await screen.findByRole('button', { name: /Години за 14\.12/ }))
    await waitFor(() => expect(query(r)).toMatchObject({ from: '2026-12-14', to: '2026-12-14' }))
    await userEvent.click(screen.getByRole('button', { name: 'Назад до 14.12.2026' }))
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/archive/daily'))
    expect(query(r)).toMatchObject({ from: '2026-12-01', to: '2026-12-15' })
  })
})

describe('pages of the list', () => {
  const counter = () => screen.getAllByRole('navigation', { name: 'Розмір сторінки' })[0]

  it('show the newest month first and step to older ones', async () => {
    open('/m/archive/daily?line=1&from=2026-10-01&to=2026-12-15')
    await summary()
    expect(counter()).toHaveTextContent('1 з 3')
    expect(screen.getByRole('button', { name: /^15\.12/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^30\.11/ })).toBeNull()

    await userEvent.click(within(counter()).getByRole('button', { name: /^Наступна сторінка/ }))
    expect(counter()).toHaveTextContent('2 з 3')
    expect(screen.getByRole('button', { name: /^30\.11/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^15\.12/ })).toBeNull()
    // The summary still speaks of the whole period.
    expect(await summary()).toHaveTextContent('76 з 76')
  })

  it('end with a partial page and stop there', async () => {
    open('/m/archive/daily?line=1&from=2026-10-20&to=2026-12-15')
    await summary()
    const older = () => within(counter()).getByRole('button', { name: /^Наступна сторінка/ })
    await userEvent.click(older())
    await userEvent.click(older())
    expect(counter()).toHaveTextContent('3 з 3')
    expect(older()).toBeDisabled()
    expect(screen.getByRole('button', { name: /^20\.10(?! –)/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^19\.10/ })).toBeNull()
  })

  it('are kept across the tabs, and start again for another period or line', async () => {
    const r = open('/m/archive/daily?line=1&from=2026-10-01&to=2026-12-15')
    await summary()
    await userEvent.click(within(counter()).getByRole('button', { name: /^Наступна сторінка/ }))
    expect(counter()).toHaveTextContent('2 з 3')

    await tab('Огляд')
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/overview'))
    await tab('Добовий')
    await summary()
    expect(counter()).toHaveTextContent('2 з 3')

    await act(() => r.navigate('/m/archive/daily?line=2&from=2026-10-01&to=2026-12-15'))
    await summary()
    await waitFor(() => expect(counter()).toHaveTextContent('1 з 3'))

    await userEvent.click(within(counter()).getByRole('button', { name: /^Наступна сторінка/ }))
    await act(() => r.navigate('/m/archive/daily?line=2&from=2026-09-30&to=2026-12-15'))
    await summary()
    await waitFor(() => expect(counter()).toHaveTextContent('1 з 3'))
  })

  it('of hours are gas days by default, with the size kept per archive', async () => {
    open('/m/archive/hourly?line=1&from=2026-12-10&to=2026-12-16')
    await summary()
    expect(counter()).toHaveTextContent('1 з 7')
    await userEvent.selectOptions(within(counter()).getByRole('combobox'), 'week')
    expect(counter()).toHaveTextContent('1 з 2')
    expect(useMobileStore.getState().pageUnits).toEqual({ daily: 'month', hourly: 'week' })
  })
})

describe('the chart on the whole screen', () => {
  beforeEach(() => localStorage.setItem('hlv-m-archive-view-daily', '"chart"'))

  it('opens with «Розгорнути» as a step of history: Back and ✕ close it, the page stays', async () => {
    const enter = vi.fn(() => Promise.resolve())
    Object.defineProperty(document, 'fullscreenEnabled', { value: true, configurable: true })
    document.documentElement.requestFullscreen = enter as never
    const r = open('/m/archive/daily?line=1&from=2026-12-01&to=2026-12-15')
    await summary()

    await userEvent.click(await screen.findByRole('button', { name: /Розгорнути/ }, { timeout: 8000 }))
    expect(await screen.findByRole('dialog', { name: 'Нитка 1' })).toBeInTheDocument()
    expect(enter).toHaveBeenCalledTimes(1)
    expect(r.state.location.state).toMatchObject({ sheet: { k: 'chart' } })
    // The series stay switchable in the full view.
    expect(
      within(screen.getByRole('dialog', { name: 'Нитка 1' })).getByRole('button', { name: /Об.єм/ }),
    ).toHaveAttribute('aria-pressed', 'true')

    await act(() => r.navigate(-1))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Нитка 1' })).toBeNull())
    expect(r.state.location.pathname).toBe('/m/archive/daily')

    await userEvent.click(screen.getByRole('button', { name: /Розгорнути/ }))
    const view = await screen.findByRole('dialog', { name: 'Нитка 1' })
    await userEvent.click(within(view).getByRole('button', { name: 'Закрити' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Нитка 1' })).toBeNull())
    expect(r.state.location.pathname).toBe('/m/archive/daily')
    expect(r.state.location.state?.sheet).toBeUndefined()
  })

  it('opens when the phone is turned sideways and closes when it is turned back', async () => {
    let landscape = false
    const listeners = new Set<(e: { matches: boolean }) => void>()
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (q: string) =>
        ({
          get matches() {
            return q.includes('landscape') ? landscape : false
          },
          media: q,
          addEventListener: (_: string, f: (e: { matches: boolean }) => void) => listeners.add(f),
          removeEventListener: (_: string, f: (e: { matches: boolean }) => void) =>
            listeners.delete(f),
          addListener: () => {},
          removeListener: () => {},
        }) as never,
    )
    const turn = (to: boolean) =>
      act(() => {
        landscape = to
        listeners.forEach((f) => f({ matches: to }))
      })
    const r = open('/m/archive/daily?line=1&from=2026-12-01&to=2026-12-15')
    await screen.findByRole('button', { name: /Розгорнути/ }, { timeout: 8000 })

    await turn(true)
    expect(await screen.findByRole('dialog', { name: 'Нитка 1' })).toBeInTheDocument()
    expect(r.state.location.state).toMatchObject({ sheet: { k: 'chart', auto: true } })
    await turn(false)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Нитка 1' })).toBeNull())
    expect(r.state.location.pathname).toBe('/m/archive/daily')
  })
})
