/**
 * The fixes of the review round: unknown counters, a stale or removed line, a
 * change of user, Back after «Години за…», periods that follow the gas day and
 * a logout that could not reach the server. Over the in-memory backend.
 */
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { endMobileSession } from '@/app/endMobileSession'
import { getArchiveColumns } from '@/domain/archiveColumns'
import { exportArchiveToExcel } from '@/features/archive/exportArchive'
import { useArchiveData } from '@/features/archive/useArchiveData'
import { useOverviewData } from '@/features/overview/useOverviewData'
import { ApiError } from '@/lib/apiClient'
import { writeSheet } from '@/lib/xlsx'
import { LanguageProvider } from '@/locales/LanguageContext'
import { useSelectionStore, type LineMeta } from '@/store/selectionStore'
import { browserStubs, fakeBackend, hoursUpTo } from '@/test/fakeBackend'
import { MobileApp } from './MobileApp'
import { useMobileStore } from './mobileStore'

const logout = vi.fn<() => Promise<void>>()
vi.mock('@/features/auth/UserContext', () => ({
  useUser: () => ({ user: { username: 'op', role: 'viewer' }, logout }),
}))
vi.mock('@/lib/xlsx', async (original) => ({
  ...(await original<typeof import('@/lib/xlsx')>()),
  writeSheet: vi.fn(async () => true),
}))

const LOW: LineMeta = {
  kind: 'physical',
  name: 'Нитка 1',
  meter: false,
  is_high_pressure: false,
  pressure_unit: 'кгс/см²',
  dp_unit: 'кгс/м²',
}
const DPD: LineMeta = { kind: 'dpd', name: 'ДПД 1', pressure_unit: null }

let back: ReturnType<typeof fakeBackend>
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })
const wrapper =
  (client: QueryClient) =>
  ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )

beforeAll(browserStubs)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 16, 13, 30) })
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  useMobileStore.setState(useMobileStore.getInitialState(), true)
  useSelectionStore.setState({ branchId: 1, lineId: null, lineMeta: null, groupSel: null })
  logout.mockReset()
  back = fakeBackend()
  back.db.lastPeriod = '2026-12-16T12:00:00'
  back.db.lines = [{ id: 1, lumg_id: 10, gas_volume_calc_id: 100, ...LOW } as never]
  back.db.dpdLines = [{ id: 7, lumg_id: 10, branch_id: 1, ...DPD }]
  back.db.hourly = hoursUpTo(1, '2026-12-16T12', 72, (i) => ({ volume: 100 + i, pressure: 5 }))
  back.db.daily = ['2026-12-13', '2026-12-14', '2026-12-15'].map((period) => ({
    line_id: 1,
    period,
    volume: 2400,
    pressure: 5,
  }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function openArchive(path: string, id: number | null, meta: LineMeta | null) {
  useSelectionStore.getState().selectLine(id, meta)
  const router = createMemoryRouter(
    [
      { path: '/m/*', element: <MobileApp /> },
      { path: '*', element: <div>desktop</div> },
    ],
    { initialEntries: [path] },
  )
  render(
    <MantineProvider>
      <QueryClientProvider client={newClient()}>
        <LanguageProvider>
          <RouterProvider router={router} />
        </LanguageProvider>
      </QueryClientProvider>
    </MantineProvider>,
  )
  return router
}

const textOf = (el: Element) => (el.textContent ?? '').replace(/\s/g, ' ')
const summaryCard = () => screen.findByRole('button', { name: /Підсумок$/ })
const search = (router: ReturnType<typeof openArchive>) =>
  Object.fromEntries(new URLSearchParams(router.state.location.search))

describe('counters that could not be loaded', () => {
  beforeEach(() => {
    back.db.alarms = ['2026-12-15T09:10:00']
    back.db.failing.set('/edit_counts/', null)
    // The summary counts the events of the whole period for itself.
    back.db.failing.set('/edit/', null)
  })

  it('come back as unknown, not as 0, while the rows still load', async () => {
    const range = { fromDate: '2026-12-15', toDate: '2026-12-15' }
    const { result } = renderHook(
      () => useArchiveData({ lineId: 1, meta: LOW, type: 'daily', range, enabled: true }),
      { wrapper: wrapper(newClient()) },
    )
    await waitFor(() => expect(result.current.data).toBeDefined())
    expect(result.current.data).toHaveLength(1)
    expect(result.current.data![0]).toMatchObject({ edit_counts: null, sys_counts: 1 })
  })

  it('show a dash and a notice on the phone, in the table and in the summary', async () => {
    openArchive('/m/archive/hourly?line=1&from=2026-12-15&to=2026-12-15', 1, LOW)
    await summaryCard()
    expect(screen.getAllByRole('note')[0]).toHaveTextContent('не завантажено')
    expect(screen.getAllByLabelText('Зміни: —').length).toBeGreaterThan(0)

    await userEvent.click(await summaryCard())
    const sheet = await screen.findByRole('dialog')
    await waitFor(() => expect(textOf(sheet)).toMatch(/Зміни\s*—/))
    expect(within(sheet).getByRole('note')).toBeInTheDocument()
  })

  it('reach Excel as a dash with a note under the table', async () => {
    const rows = [{ period: '2026-12-15', volume: 5, edit_counts: null, sys_counts: 0 }]
    const columns = getArchiveColumns({
      archiveType: 'daily',
      lineUnits: {},
      pressureUnit: 'кгс/см²',
      dpUnit: 'кгс/м²',
      t: (k) => k,
    })
    exportArchiveToExcel(rows, columns, 'daily', 'file', 'NOTE')
    const aoa = vi.mocked(writeSheet).mock.calls[0][2]
    const row = aoa[1]
    expect(row[columns.findIndex((c) => c.key === 'edit_counts')]).toBe('—')
    expect(row[columns.findIndex((c) => c.key === 'sys_counts')]).toBe(0)
    expect(aoa.at(-1)).toEqual(['NOTE'])
  })
})

describe('the overview and ДПД lines', () => {
  it('works for a branch that has no ДПД lines at all', async () => {
    back.db.dpdLines = []
    back.db.lines = [{ id: 1, lumg_id: 10, gas_volume_calc_id: 100, include_in_report: true } as never]
    const { result } = renderHook(() => useOverviewData(1), { wrapper: wrapper(newClient()) })
    await waitFor(() => expect(result.current.data).toBeDefined())
    expect(result.current.error).toBeNull()
    expect(result.current.data!.totalLines).toBe(1)
  })
})

describe('the line description saved on the phone', () => {
  it('is corrected from the line tree', async () => {
    // Saved before an administrator changed the line to a high-pressure one.
    back.db.lines = [
      { id: 1, lumg_id: 10, gas_volume_calc_id: 100, ...LOW, name: 'Нитка 1 нова', is_high_pressure: true } as never,
    ]
    openArchive('/m/archive/daily?line=1', 1, LOW)
    await waitFor(() =>
      expect(useSelectionStore.getState().lineMeta).toMatchObject({
        name: 'Нитка 1 нова',
        is_high_pressure: true,
      }),
    )
    expect(textOf(await screen.findByRole('banner'))).toContain('Нитка 1 нова')
  })

  it('of a removed line gives way to the picker', async () => {
    back.db.lines = []
    openArchive('/m/archive/daily', 1, LOW)
    expect(await screen.findByText('Оберіть лінію')).toBeInTheDocument()
    await waitFor(() => expect(useSelectionStore.getState().lineId).toBeNull())
  })

  it('stays when the part of the tree with its kind failed to load', async () => {
    back.db.failing.set('/dpd_lines/', null)
    back.db.hourlyDpd = hoursUpTo(7, '2026-12-16T12', 30, () => ({ volume: 2, pressure: 1 }))
    openArchive('/m/archive/hourly?line=7', 7, DPD)
    await summaryCard()
    expect(useSelectionStore.getState().lineId).toBe(7)
    expect(screen.queryByText('Оберіть лінію')).toBeNull()
  })
})

describe('a change of user', () => {
  const router = (entries: { pathname: string; state?: unknown }[]) =>
    createMemoryRouter([{ path: '*', element: <div /> }], {
      initialEntries: entries,
      initialIndex: entries.length - 1,
    })

  it('leaves the phone on the overview with nothing of the previous user', async () => {
    useSelectionStore.getState().selectLine(1, LOW)
    useMobileStore.getState().setFilter('stale')
    useMobileStore.getState().setPeriod('daily', { from: '2026-11-01', to: '2026-11-30' })
    localStorage.setItem('hlv-color-scheme', 'light')
    localStorage.setItem('hlv-ui-version', 'mobile')
    const r = router([
      { pathname: '/m/archive/daily' },
      { pathname: '/m/archive/daily', state: { sheet: { k: 'menu' } } },
    ])
    endMobileSession(r)
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/overview'))
    expect(r.state.location.state).toBeNull()
    expect(useSelectionStore.getState().lineId).toBeNull()
    expect(useMobileStore.getState()).toMatchObject({
      filter: 'all',
      periods: { daily: null, hourly: null },
    })
    expect(localStorage.getItem('hlv-color-scheme')).toBe('light')
    expect(localStorage.getItem('hlv-ui-version')).toBe('mobile')
  })

  it('leaves the desktop line alone', () => {
    useSelectionStore.getState().selectLine(1, LOW)
    const r = router([{ pathname: '/archive/daily' }])
    endMobileSession(r)
    expect(useSelectionStore.getState().lineId).toBe(1)
    expect(r.state.location.pathname).toBe('/archive/daily')
  })
})

describe('Back', () => {
  it('after a day’s hours and the «Добовий» tab, has no second copy of the daily archive', async () => {
    const r = openArchive('/m/archive/daily?line=1&from=2026-12-13&to=2026-12-15', 1, LOW)
    await summaryCard()
    await userEvent.click(screen.getByRole('button', { name: /^14\.12/ }))
    await userEvent.click(await screen.findByRole('button', { name: /Години за 14\.12/ }))
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/archive/hourly'))
    expect(screen.getByRole('button', { name: 'Назад до 14.12.2026' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Добовий' }))
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/archive/daily'))
    expect(search(r)).toMatchObject({ from: '2026-12-13', to: '2026-12-15' })
    expect(r.state.historyAction).toBe('POP')
    expect(screen.queryByRole('button', { name: /^Назад/ })).toBeNull()
  })
})

describe('periods', () => {
  const resume = async (when: Date) => {
    vi.setSystemTime(when)
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
  }
  /** The period button, between the two arrows. */
  const periodButton = () => within(screen.getByRole('main')).getAllByRole('button')[1]
  const periodTitle = () => textOf(periodButton())

  it('«Поточний місяць» follows the gas day when the app is resumed', async () => {
    const r = openArchive('/m/archive/daily?line=1', 1, LOW)
    await summaryCard()
    // The month name is dayjs's, whose language the app sets at start.
    expect(periodTitle()).toContain('01.12 – 16.12')
    await resume(new Date(2027, 0, 1, 8, 0))
    // One day of the month so far: the note names just that day.
    await waitFor(() => expect(periodTitle()).toMatch(/2027.*01\.01$/))
    expect(search(r).from).toBeUndefined()
  })

  it('«Поточна доба» is the new gas day after 07:00, and not before', async () => {
    openArchive('/m/archive/hourly?line=1', 1, LOW)
    await summaryCard()
    await resume(new Date(2026, 11, 17, 6, 59))
    expect(periodTitle()).toContain('16.12.2026')
    await resume(new Date(2026, 11, 17, 7, 0))
    await waitFor(() => expect(periodTitle()).toContain('17.12.2026'))
  })

  it('a preset is kept by name; picked dates stay fixed', async () => {
    const r = openArchive('/m/archive/daily?line=1&from=2026-12-13&to=2026-12-15', 1, LOW)
    await summaryCard()
    await resume(new Date(2027, 0, 1, 8, 0))
    expect(search(r)).toMatchObject({ from: '2026-12-13', to: '2026-12-15' })

    await userEvent.click(periodButton())
    const sheet = await screen.findByRole('dialog')
    await userEvent.click(within(sheet).getByRole('button', { name: /Поточний місяць/ }))
    await waitFor(() => expect(search(r).period).toBe('month'))
    expect(useMobileStore.getState().periods.daily).toEqual({ preset: 'month' })
  })
})

describe('logout', () => {
  it.each([
    ['no connection', new ApiError('failed', null, '/auth/logout'), 'Немає звʼязку із сервером'],
    ['a server error', new ApiError('boom', 502, '/auth/logout'), '502'],
  ])('that fails on %s says the user is still logged in', async (_name, error, detail) => {
    logout.mockRejectedValue(error)
    openArchive('/m/overview', null, null)
    await userEvent.click(await screen.findByRole('button', { name: 'Меню' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Вийти' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Ви не вийшли з облікового запису')
    expect(alert).toHaveTextContent(detail)
    expect(logout).toHaveBeenCalledTimes(1)
  })
})
