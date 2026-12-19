/**
 * The footer of the desktop archives counts every alarm and change of the
 * period, with or without a record to show it on, and so the same number as the
 * phone. The real pages, with the backend in memory.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MobileApp } from '@/features/mobile/MobileApp'
import { resetMobileStore } from '@/features/mobile/mobileStore'
import { writeSheet } from '@/lib/xlsx'
import { LanguageProvider } from '@/locales/LanguageContext'
import { useSelectionStore, type LineMeta } from '@/store/selectionStore'
import { browserStubs, fakeBackend, hoursUpTo } from '@/test/fakeBackend'
import { ArchivePage } from './ArchivePage'

vi.mock('@/features/auth/UserContext', () => ({
  useUser: () => ({ user: { username: 'op', role: 'viewer' }, logout: vi.fn() }),
}))
vi.mock('@/lib/xlsx', async (original) => ({
  ...(await original<typeof import('@/lib/xlsx')>()),
  writeSheet: vi.fn(async () => true),
}))
vi.setConfig({ testTimeout: 20_000 })

const LINE: LineMeta = {
  kind: 'physical',
  name: 'Нитка 1',
  meter: false,
  is_high_pressure: true,
  pressure_unit: 'кгс/см²',
  dp_unit: 'кгс/м²',
}
let back: ReturnType<typeof fakeBackend>

// Of the gas days 24 and 25 October 2026. The clocks go back on the 25th at 04:00.
const EVENTS = [
  '2026-10-24T06:59:59', // the day before
  '2026-10-24T07:00:00',
  '2026-10-25T03:10:00',
  '2026-10-25T03:50:00',
  '2026-10-25T12:00:00',
  '2026-10-26T06:59:59',
  '2026-10-26T07:00:00', // the day after
]

beforeAll(browserStubs)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 16, 13, 30) })
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  resetMobileStore()
  vi.mocked(writeSheet).mockClear()
  back = fakeBackend()
  back.db.lastPeriod = '2026-12-16T12:00:00'
  back.db.lines = [1, 2].map(
    (id) => ({ id, lumg_id: 10, gas_volume_calc_id: 100, ...LINE, name: `Нитка ${id}` }) as never,
  )
  // No record for the 25th, nor for the hours 03:00 and 12:00 of that date.
  back.db.daily = [{ line_id: 1, period: '2026-10-24', volume: 100, pressure: 5 }]
  back.db.hourly = hoursUpTo(1, '2026-10-26T06', 48, () => ({ volume: 1, pressure: 5 })).filter(
    (h) => !/2026-10-25T(03|12)/.test(h.period),
  )
  back.db.alarms = EVENTS
  back.db.edits = EVENTS.slice(0, 4)
  select()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function select(id = 1, meta = LINE) {
  useSelectionStore.setState({
    branchId: 1,
    lineId: id,
    lineMeta: meta,
    groupSel: null,
    dateFilterEnabled: true,
    dateRange: { fromDate: '2026-10-24', toDate: '2026-10-25' },
  })
}

function show(path: string) {
  const router = createMemoryRouter(
    [
      { path: '/archive/:type', element: <ArchivePage /> },
      { path: '/m/*', element: <MobileApp /> },
    ],
    { initialEntries: [path] },
  )
  render(
    <MantineProvider env="test">
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <LanguageProvider>
          <RouterProvider router={router} />
        </LanguageProvider>
      </QueryClientProvider>
    </MantineProvider>,
  )
}

/** The footer of the table: what stands under «И» and «А». */
async function footer() {
  const label = await screen.findByText('Підсумок')
  const cells = [...label.closest('tr')!.children].map((c) => c.textContent!.trim())
  return { changes: cells.at(-2)!, alarms: cells.at(-1)!, cells }
}
const totals = async () => {
  const { changes, alarms } = await footer()
  return [changes, alarms].map((x) => x.match(/—|\d+([,.]\d+)?/)?.[0])
}
/** Those of the period's summary on the phone. */
async function phone(kind: 'daily' | 'hourly') {
  show(`/m/archive/${kind}?line=1&from=2026-10-24&to=2026-10-25`)
  await userEvent.click(await screen.findByRole('button', { name: /Підсумок$/ }))
  const sheet = within(await screen.findByRole('dialog'))
  await waitFor(() => expect(sheet.queryByText('…')).toBeNull())
  return ['Зміни', 'Аварії'].map(
    (name) => sheet.getByText(name).parentElement!.textContent!.match(/—|\d+/)?.[0],
  )
}

describe('the same number as on the phone', () => {
  it.each(['daily', 'hourly'] as const)('%s', async (kind) => {
    show(`/archive/${kind}`)
    const desktop = await totals()
    expect(desktop).toEqual(['3', '5'])
    cleanup()
    expect(await phone(kind)).toEqual(desktop)
  })

  it.each(['daily', 'hourly'] as const)('%s, from the requests there were', async (kind) => {
    show(`/archive/${kind}`)
    await totals()
    const asked = back.get.mock.calls.map(([e]) => e).filter((e) => /sys|edit/.test(e))
    expect(asked.filter((e) => e !== '/sys_counts/' && e !== '/edit_counts/')).toEqual([])
  })
})

it('counts over the hours typed in, and no further', async () => {
  useSelectionStore.setState({
    dateRange: { fromDate: '2026-10-25 02:00:00', toDate: '2026-10-25 12:00:00' },
  })
  show('/archive/hourly')
  expect(await totals()).toEqual(['2', '3'])
})

it('covers the whole period from any page of the table', async () => {
  localStorage.setItem('hlv-archive-pagesize-hourly', '24')
  show('/archive/hourly')
  expect(await totals()).toEqual(['3', '5'])
  expect(document.querySelectorAll('tbody tr[data-row]')).toHaveLength(24)
})

it('a count that could not be loaded is a dash, the other is not', async () => {
  back.db.failing.set('/sys_counts/', null)
  show('/archive/daily')
  expect(await totals()).toEqual(['3', '—'])
})

it('another line has its own', async () => {
  back.db.daily.push({ line_id: 2, period: '2026-10-24', volume: 1, pressure: 5 })
  const real = back.get.getMockImplementation()!
  back.get.mockImplementation(async (e, p) => {
    const ids = (p as { line_id?: number[] } | undefined)?.line_id
    return /_counts/.test(e) && ids?.[0] === 2 ? ([] as never) : real(e, p)
  })
  select(2, { ...LINE, name: 'Нитка 2' })
  show('/archive/daily')
  expect(await totals()).toEqual(['0', '0'])
})

it('the least, the most and the average stay those of the rows', async () => {
  back.db.daily = ['2026-10-23', '2026-10-24'].map((period) => ({ line_id: 1, period, volume: 1 }))
  useSelectionStore.setState({ dateRange: { fromDate: '2026-10-23', toDate: '2026-10-25' } })
  // The 23rd has 1 alarm, the 24th has 3, and the 25th 2 with no record.
  for (const [how, shown] of [
    ['sum', '6'],
    ['min', '1'],
    ['max', '3'],
    ['avg', '2'],
  ]) {
    localStorage.setItem('hlv-archive-agg-cols-daily', JSON.stringify({ sys_counts: how }))
    show('/archive/daily')
    await waitFor(async () => expect((await totals())[1]).toBe(shown))
    cleanup()
  }
})

it('a ДПД line has no such columns', async () => {
  back.db.lines = []
  back.db.dpdLines = [{ id: 1, name: 'ДПД 1', lumg_id: 10, branch_id: 1 }]
  back.db.dailyDpd = back.db.daily
  select(1, { ...LINE, kind: 'dpd', name: 'ДПД 1' })
  show('/archive/daily')
  const { cells } = await footer()
  expect(cells).toHaveLength(document.querySelectorAll('thead th').length)
  expect(back.get.mock.calls.some(([e]) => /_counts/.test(e))).toBe(false)
})

it('a node of the tree shows volumes of its lines and no events', async () => {
  useSelectionStore.setState({
    lineId: null,
    lineMeta: null,
    groupSel: { kind: 'lumg', id: 10, name: 'ЛУМГ 1' } as never,
  })
  show('/archive/daily')
  await waitFor(() =>
    expect(
      back.get.mock.calls.some(([, p]) => (p as { line_id?: number[] })?.line_id?.length === 2),
    ).toBe(true),
  )
  expect(back.get.mock.calls.some(([e]) => /_counts/.test(e))).toBe(false)
})

it('Excel has the rows and no totals, so nothing there to disagree', async () => {
  show('/archive/daily')
  await footer()
  await userEvent.keyboard('{Alt>}e{/Alt}')
  await waitFor(() => expect(writeSheet).toHaveBeenCalled())
  const sheet = vi.mocked(writeSheet).mock.calls[0][2] as unknown[][]
  expect(sheet).toHaveLength(2)
  expect(sheet[0]).toHaveLength(sheet[1].length)
  expect(sheet[1].slice(-2)).toEqual([3, 3])
})
