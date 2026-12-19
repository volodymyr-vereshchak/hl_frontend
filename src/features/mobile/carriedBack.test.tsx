/** Returning to an archive underneath, and turning the phone over an open sheet. */
import { act, render, screen, waitFor } from '@testing-library/react'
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
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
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

describe('back to a daily archive already underneath', () => {
  /** Daily for half of December → its 14th → the hours of that day. */
  async function toTheHoursOfADay() {
    const r = open('/m/archive/daily?line=1&from=2026-12-01&to=2026-12-15')
    await summary()
    await userEvent.click(screen.getByRole('button', { name: /^14\.12/ }))
    await userEvent.click(await screen.findByRole('button', { name: /Години за 14\.12/ }))
    await waitFor(() => expect(query(r)).toMatchObject({ from: '2026-12-14', to: '2026-12-14' }))
    await summary()
    return r
  }

  it('takes along the period chosen for the hours since', async () => {
    const r = await toTheHoursOfADay()
    await act(() =>
      r.navigate('/m/archive/hourly?line=1&from=2026-10-01&to=2026-11-30', {
        replace: true,
        state: r.state.location.state,
      }),
    )
    await summary()
    await tab('Добовий')
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/archive/daily'))
    await waitFor(() => expect(query(r)).toMatchObject({ from: '2026-10-01', to: '2026-11-30' }))
    // Still the first screen: no second daily archive was put on top.
    expect(screen.queryByRole('button', { name: /^Назад/ })).toBeNull()
  })

  it('finds the daily period as it was after a single day', async () => {
    const r = await toTheHoursOfADay()
    await tab('Добовий')
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/archive/daily'))
    expect(query(r)).toMatchObject({ from: '2026-12-01', to: '2026-12-15' })
    expect(screen.queryByRole('button', { name: /^Назад/ })).toBeNull()
  })
})

describe('turning the phone with a sheet open', () => {
  it('keeps the sheet; with it closed the chart opens', async () => {
    localStorage.setItem('hlv-m-archive-view-daily', '"chart"')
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
    await userEvent.click(screen.getByRole('button', { name: /01\.12 – 15\.12/ }))
    await waitFor(() => expect(r.state.location.state?.sheet).toBeDefined())
    const sheet = r.state.location.state.sheet

    await turn(true)
    expect(r.state.location.state.sheet).toEqual(sheet)
    expect(screen.queryByRole('dialog', { name: 'Нитка 1' })).toBeNull()

    await turn(false)
    await act(() => r.navigate(-1))
    await waitFor(() => expect(r.state.location.state?.sheet).toBeUndefined())
    await turn(true)
    expect(await screen.findByRole('dialog', { name: 'Нитка 1' })).toBeInTheDocument()
  })
})
