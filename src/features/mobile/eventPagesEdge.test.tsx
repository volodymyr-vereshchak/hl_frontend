/**
 * Edges of the paged alarms and changes: answers out of order, sizes and
 * refreshes on a far page, reloads, logout, and numbers of the summary that
 * must belong to the line and the period on screen. The plain behaviour is in
 * eventPages.test.tsx. In-memory backend, real router and history.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider, type InitialEntry } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { endMobileSession } from '@/app/endMobileSession'
import { LanguageProvider } from '@/locales/LanguageContext'
import { useSelectionStore, type LineMeta } from '@/store/selectionStore'
import { browserStubs, fakeBackend, hoursUpTo } from '@/test/fakeBackend'
import { MobileApp } from './MobileApp'
import { eventPageMemory, resetMobileStore } from './mobileStore'
import { useEventPage } from './useEventPage'

vi.mock('@/features/auth/UserContext', () => ({
  useUser: () => ({ user: { username: 'op', role: 'viewer' }, logout: vi.fn() }),
}))
vi.setConfig({ testTimeout: 20_000 })

const LINE: LineMeta = {
  kind: 'physical',
  name: 'Нитка 1',
  meter: false,
  is_high_pressure: false,
  pressure_unit: 'кгс/см²',
  dp_unit: 'кгс/м²',
}
let back: ReturnType<typeof fakeBackend>
let client: QueryClient

/** `n` events of the gas day 14.12.2026, eleven seconds apart, oldest first. */
const events = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    new Date(Date.UTC(2026, 11, 14, 7) + i * 11_000).toISOString().slice(0, 19),
  )

beforeAll(browserStubs)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 16, 13, 30) })
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  resetMobileStore()
  useSelectionStore.setState({ branchId: 1, lineId: 1, lineMeta: LINE, groupSel: null })
  back = fakeBackend()
  back.db.lastPeriod = '2026-12-16T12:00:00'
  back.db.lines = [
    { id: 1, lumg_id: 10, gas_volume_calc_id: 100, ...LINE } as never,
    { id: 2, lumg_id: 10, gas_volume_calc_id: 100, ...LINE, name: 'Нитка 2' } as never,
  ]
  back.db.hourly = hoursUpTo(1, '2026-12-16T12', 72, () => ({ volume: 100, pressure: 5 }))
  back.db.daily = [1, 2].flatMap((line_id) =>
    ['2026-12-13', '2026-12-14', '2026-12-15'].map((period) => ({
      line_id,
      period,
      volume: 100,
      pressure: 5,
    })),
  )
  back.db.alarms = events(220)
})
afterEach(() => {
  onlineManager.setOnline(true)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const DAY = '/m/archive/sys?line=1&from=2026-12-14&to=2026-12-14'
const DAILY = '/m/archive/daily?line=1&from=2026-12-01&to=2026-12-15'

function open(entries: InitialEntry | InitialEntry[]) {
  // As fresh as the application takes an answer for (lib/queryClient).
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })
  const list = Array.isArray(entries) ? entries : [entries]
  const router = createMemoryRouter(
    [
      { path: '/m/*', element: <MobileApp /> },
      { path: '*', element: <div>desktop</div> },
    ],
    { initialEntries: list, initialIndex: list.length - 1 },
  )
  render(
    <MantineProvider env="test">
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <RouterProvider router={router} />
        </LanguageProvider>
      </QueryClientProvider>
    </MantineProvider>,
  )
  return router
}
type Router = ReturnType<typeof open>

const where = (r: Router) => r.state.location.pathname.replace('/m/', '')
const arrived = (r: Router, path: string) => waitFor(() => expect(where(r)).toBe(path))
const systemBack = (r: Router) => act(() => r.navigate(-1))
const rows = () => [...document.querySelectorAll('main li')]
/** The time of the newest event on the page. */
const top = () => rows()[0]?.querySelector('b')?.textContent
const time = (i: number) => String(events(220)[i]).slice(11)
const mainText = () => screen.getByRole('main', { hidden: true }).textContent!.replace(/\s/g, ' ')
const pagers = () => screen.getAllByRole('navigation', { name: 'Розмір сторінки' })
const place = () => pagers()[0].querySelector('div')!.textContent!.replace(/\s/g, ' ')
const onPage = (text: string) => waitFor(() => expect(place()).toBe(text))
const older = () =>
  userEvent.click(within(pagers()[0]).getByRole('button', { name: /^Наступна/ }))
const newer = () =>
  userEvent.click(within(pagers()[0]).getByRole('button', { name: /^Попередня/ }))
const pickSize = (n: string) =>
  userEvent.selectOptions(within(pagers()[0]).getByRole('combobox'), n)
const refresh = () => userEvent.click(screen.getByRole('button', { name: 'Оновити' }))
const settled = () => waitFor(() => expect(client.isFetching()).toBe(0))
const skips = () =>
  back.get.mock.calls
    .filter(([e]) => e === '/sys/paged/')
    .map(([, p]) => (p as { skip: number }).skip)

/** Holds the answers of the alarms back; `release(skip)` lets one page go. */
function hold() {
  const real = back.get.getMockImplementation()!
  const waiting = new Map<number, () => void>()
  back.get.mockImplementation(async (e, p) => {
    if (e === '/sys/paged/')
      await new Promise<void>((go) => waiting.set((p as { skip: number }).skip, go))
    return real(e, p)
  })
  return (skip: number) => act(async () => waiting.get(skip)!())
}

async function openList() {
  const r = open(DAY)
  await screen.findByRole('button', { name: /^Назад до/ })
  await onPage('1–501 з 5')
  await settled()
  return r
}
async function toPage3() {
  await older()
  await older()
  await onPage('101–1503 з 5')
  await settled()
}
const openSummary = async () => {
  await userEvent.click(await screen.findByRole('button', { name: /Підсумок$/ }))
  return within(await screen.findByRole('dialog'))
}

describe('answers out of order', () => {
  it('a late older page never takes the place of the one asked for after it', async () => {
    await openList()
    const release = hold()
    await older()
    await older()
    await onPage('101–1503 з 5')
    await release(100)
    await waitFor(() => expect(top()).toBe(time(119)))
    await release(50)
    await settled()
    expect(place()).toBe('101–1503 з 5')
    expect(top()).toBe(time(119))
    // It was not lost either: page 2 is there at once.
    await newer()
    expect(top()).toBe(time(169))
  })

  it('the answer of a page that was left again does not move the list', async () => {
    await openList()
    const release = hold()
    await older()
    await newer()
    expect(place()).toBe('1–501 з 5')
    expect(top()).toBe(time(219))
    await release(50)
    await settled()
    expect(place()).toBe('1–501 з 5')
    expect(top()).toBe(time(219))
    expect(screen.getByRole('list')).toHaveAttribute('aria-busy', 'false')
  })

  it('quick taps stop at the last page', async () => {
    await openList()
    const release = hold()
    for (let i = 0; i < 8; i++) await older()
    await onPage('201–2205 з 5')
    await release(200)
    await waitFor(() => expect(rows()).toHaveLength(20))
    expect(top()).toBe(time(19))
    expect(Math.max(...skips())).toBe(200)
  })
})

describe('the size of a page', () => {
  it('changed on the last page keeps its first event on screen', async () => {
    await openList()
    for (let i = 0; i < 4; i++) await older()
    await onPage('201–2205 з 5')
    await pickSize('10')
    await onPage('201–21021 з 22')
    await waitFor(() => expect(top()).toBe(time(19)))
    await older()
    await onPage('211–22022 з 22')
    await pickSize('100')
    await onPage('201–2203 з 3')
    await waitFor(() => expect(rows()).toHaveLength(20))
    expect(top()).toBe(time(19))
  })

  it('that fails to load keeps the total and can be changed back', async () => {
    await openList()
    back.db.failing.set('/sys/', 500)
    await pickSize('100')
    expect(await screen.findByText('Помилка завантаження даних')).toBeInTheDocument()
    expect(mainText()).toContain('220 записів')
    await pickSize('50')
    await waitFor(() => expect(rows()).toHaveLength(50))
    expect(place()).toBe('1–501 з 5')
  })

  it.each(['7', '"50"', 'null', '{bad', '1e9'])('stored as %s is the default one', async (v) => {
    localStorage.setItem('hlv-m-event-page-size', v)
    await openList()
    expect(rows()).toHaveLength(50)
    expect(within(pagers()[0]).getByRole('combobox')).toHaveValue('50')
  })
})

describe('page 3', () => {
  it('is the only one a refresh asks for, and it stays open', async () => {
    await openList()
    await toPage3()
    back.get.mockClear()
    back.db.alarms = [...events(220), '2026-12-15T06:59:59']
    await refresh()
    await waitFor(() => expect(mainText()).toContain('221 запис'))
    await settled()
    expect(skips()).toEqual([100])
    expect(place()).toBe('101–1503 з 5')
    expect(top()).toBe(time(120))
  })

  it('keeps its rows under a notice when the refresh fails', async () => {
    await openList()
    await toPage3()
    vi.setSystemTime(new Date(2026, 11, 16, 13, 35))
    back.db.failing.set('/', null)
    await refresh()
    expect(await screen.findByText('Немає звʼязку із сервером')).toBeInTheDocument()
    expect(top()).toBe(time(119))
    expect(place()).toBe('101–1503 з 5')
    expect(mainText()).not.toMatch(/немає/)
  })

  it('asked for with no network says so, with the pager, and loads when it is back', async () => {
    await openList()
    await act(async () => onlineManager.setOnline(false))
    await older()
    expect(await screen.findByText('Немає звʼязку із сервером')).toBeInTheDocument()
    expect(place()).toBe('51–1002 з 5')
    expect(mainText()).toContain('220 записів')
    expect(mainText()).not.toMatch(/за цей час немає/)
    await act(async () => onlineManager.setOnline(true))
    await waitFor(() => expect(top()).toBe(time(169)))
  })

  it('reloaded still leads back to the open summary and on', async () => {
    const r = open(['/m/overview', { pathname: '/m/archive/daily', search: DAILY.slice(16) }])
    const entries: InitialEntry[] = ['/m/overview']
    const note = () => {
      const { pathname, search, state } = r.state.location
      entries.push({ pathname, search, state })
    }
    note()
    const card = await openSummary()
    note()
    await userEvent.click(await card.findByRole('button', { name: /^Аварії\s*220$/ }))
    await arrived(r, 'archive/sys')
    note()
    await onPage('1–501 з 5')
    await toPage3()

    cleanup()
    resetMobileStore()
    const again = open(structuredClone(entries))
    await waitFor(() => expect(rows()).toHaveLength(50))
    await userEvent.click(screen.getByRole('button', { name: 'Назад до підсумку' }))
    await arrived(again, 'archive/daily')
    expect(
      await within(await screen.findByRole('dialog')).findByRole('button', {
        name: /^Аварії\s*220$/,
      }),
    ).toBeInTheDocument()
    await systemBack(again)
    await systemBack(again)
    await arrived(again, 'overview')
  })
})

describe('the numbers of the summary', () => {
  it.each([
    ['another period', '/m/archive/daily?line=1&from=2026-12-13&to=2026-12-13'],
    ['another line', '/m/archive/daily?line=2&from=2026-12-01&to=2026-12-15'],
  ])('of %s are not those seen before', async (_name, path) => {
    const r = open(DAILY)
    const before = await openSummary()
    await before.findByRole('button', { name: /^Аварії\s*220$/ })
    await systemBack(r)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const release = hold()
    back.db.alarms = ['2026-12-13T12:00:00']
    await act(() => r.navigate(path))
    const card = await openSummary()
    expect(await card.findByRole('button', { name: /^Аварії\s*…$/ })).toBeInTheDocument()
    await release(0)
    await userEvent.click(await card.findByRole('button', { name: /^Аварії\s*1$/ }))
    await arrived(r, 'archive/sys')
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(new URLSearchParams(r.state.location.search).get('line')).toBe(
      new URLSearchParams(path.split('?')[1]).get('line'),
    )
  })

  it('are not those of yesterday when the period moves on under the open summary', async () => {
    back.db.alarms = events(220)
    open('/m/archive/daily?line=1&period=month')
    const card = await openSummary()
    await card.findByRole('button', { name: /^Аварії\s*220$/ })
    const release = hold()
    back.db.alarms = [...events(220), '2026-12-17T07:00:00']
    vi.setSystemTime(new Date(2026, 11, 17, 7, 5))
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    const number = () =>
      within(screen.getByRole('dialog')).getByRole('button', { name: /^Аварії/ }).textContent
    await waitFor(() => expect(number()).toMatch(/…$/))
    await release(0)
    await waitFor(() => expect(number()).toMatch(/221$/))
  })

  it('of the 25-hour day count an event once, though two records carry it', async () => {
    const hours = hoursUpTo(1, '2026-10-25T06', 24, () => ({ volume: 1, pressure: 5 }))
    const i = hours.findIndex((h) => h.period.includes('T03'))
    back.db.hourly = [...hours.slice(0, i + 1), { ...hours[i] }, ...hours.slice(i + 1)]
    back.db.alarms = ['2026-10-25T03:00:00', '2026-10-25T03:59:59', '2026-10-25T06:59:59']
    const r = open('/m/archive/hourly?line=1&from=2026-10-24&to=2026-10-24')
    const card = await openSummary()
    await userEvent.click(await card.findByRole('button', { name: /^Аварії\s*3$/ }))
    await arrived(r, 'archive/sys')
    await waitFor(() => expect(rows()).toHaveLength(3))
  })

  it('follow a refresh of the list that they opened', async () => {
    const r = open(DAILY)
    const card = await openSummary()
    await userEvent.click(await card.findByRole('button', { name: /^Аварії\s*220$/ }))
    await onPage('1–501 з 5')
    await toPage3()
    back.db.alarms = events(230)
    await refresh()
    await waitFor(() => expect(mainText()).toContain('230 записів'))
    await systemBack(r)
    await arrived(r, 'archive/daily')
    const again = within(await screen.findByRole('dialog'))
    expect(await again.findByRole('button', { name: /^Аварії\s*230$/ })).toBeInTheDocument()
  })

  it('open one list on a double tap, and it starts from the newest each time', async () => {
    const r = open(DAILY)
    const card = await openSummary()
    const number = await card.findByRole('button', { name: /^Аварії\s*220$/ })
    act(() => {
      fireEvent.click(number)
      fireEvent.click(number)
    })
    await arrived(r, 'archive/sys')
    await onPage('1–501 з 5')
    await toPage3()
    await systemBack(r)
    await arrived(r, 'archive/daily')
    const again = within(await screen.findByRole('dialog'))
    await userEvent.click(await again.findByRole('button', { name: /^Аварії\s*220$/ }))
    await arrived(r, 'archive/sys')
    await onPage('1–501 з 5')
  })
})

// The screens are built anew for another list, which hides this; the hook must
// hold by itself.
it.each([
  ['line', { lineId: 2 }],
  ['period', { span: { from: '2026-12-13', to: '2026-12-13', kind: 'daily' as const } }],
  ['kind of events', { type: 'edit' as const }],
])('the rows kept while loading are never those of another %s', async (_name, other) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const base = {
    type: 'sys' as 'sys' | 'edit',
    lineId: 1,
    span: { from: '2026-12-14', to: '2026-12-14', kind: 'daily' as const },
    size: 50,
    page: 0,
    enabled: true,
  }
  const { result, rerender, unmount } = renderHook((p: typeof base) => useEventPage(p), {
    initialProps: base,
    wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
  })
  await waitFor(() => expect(result.current.data?.total).toBe(220))
  back.get.mockImplementation(() => new Promise(() => {}))
  rerender({ ...base, page: 1 })
  expect(result.current.data?.total).toBe(220)
  rerender({ ...base, ...other })
  expect(result.current.data).toBeUndefined()
  unmount()
})

it('a logout from a list opened by the summary leaves nothing to go back to', async () => {
  const r = open(['/m/overview', { pathname: '/m/archive/daily', search: DAILY.slice(16) }])
  const card = await openSummary()
  await userEvent.click(await card.findByRole('button', { name: /^Аварії\s*220$/ }))
  await onPage('1–501 з 5')
  await toPage3()
  await userEvent.click(screen.getByRole('button', { name: 'Меню' }))
  await screen.findByRole('dialog')
  await act(async () => endMobileSession(r))
  await arrived(r, 'overview')
  expect(eventPageMemory.size).toBe(0)
  await systemBack(r)
  expect(where(r)).toBe('overview')
})
