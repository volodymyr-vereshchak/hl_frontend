/**
 * Lists of alarms and changes page by page, and the way to them from the
 * summary of a period. Also: the overview reached with a way back behind it.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOPOLOGY_KEYS } from '@/lib/topologyKeys'
import { LanguageProvider } from '@/locales/LanguageContext'
import { useSelectionStore, type LineMeta } from '@/store/selectionStore'
import { browserStubs, fakeBackend, hoursUpTo } from '@/test/fakeBackend'
import { MobileApp } from './MobileApp'
import * as format from './format'
import { resetMobileStore, useMobileStore } from './mobileStore'

vi.mock('@/features/auth/UserContext', () => ({
  useUser: () => ({ user: { username: 'op', role: 'viewer' }, logout: vi.fn() }),
}))
// Called once by every row drawn, and by nothing else on these screens.
vi.mock('./format', async (original) => {
  const real = await original<typeof import('./format')>()
  return { ...real, dayMonth: vi.fn(real.dayMonth) }
})
vi.setConfig({ testTimeout: 30_000 })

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
const TOTAL = 7648

beforeAll(browserStubs)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 16, 13, 30) })
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  resetMobileStore()
  useSelectionStore.setState({ branchId: 1, lineId: 1, lineMeta: LINE, groupSel: null })
  back = fakeBackend()
  back.db.lastPeriod = '2026-12-16T12:00:00'
  back.db.lines = [{ id: 1, lumg_id: 10, gas_volume_calc_id: 100, ...LINE } as never]
  back.db.hourly = hoursUpTo(1, '2026-12-16T12', 72, () => ({ volume: 100, pressure: 5 }))
  back.db.daily = [{ line_id: 1, period: '2026-12-14', volume: 100, pressure: 5 }]
  const start = Date.UTC(2026, 11, 14, 7)
  back.db.alarms = Array.from({ length: TOTAL }, (_, i) =>
    new Date(start + i * 11_000).toISOString().slice(0, 19),
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const DAY = '/m/archive/sys?line=1&from=2026-12-14&to=2026-12-14'
const DAILY = '/m/archive/daily?line=1&from=2026-12-01&to=2026-12-15'
const HOURLY = '/m/archive/hourly?line=1&from=2026-12-14&to=2026-12-15'

function open(path: string) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } })
  const router = createMemoryRouter(
    [
      { path: '/m/*', element: <MobileApp /> },
      { path: '*', element: <div>desktop</div> },
    ],
    { initialEntries: [path] },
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

const where = (r: Router) => r.state.location.pathname.replace('/m/', '') + r.state.location.search
const arrived = (r: Router, path: string) => waitFor(() => expect(where(r)).toMatch(path))
const rows = () => [...document.querySelectorAll('main li')]
const rowCount = (n: number) => waitFor(() => expect(rows()).toHaveLength(n))
const mainText = () => screen.getByRole('main', { hidden: true }).textContent!.replace(/\s/g, ' ')
const pagers = () => screen.getAllByRole('navigation', { name: 'Розмір сторінки' })
/** The title of the page and its place, as the upper pager writes them. */
const place = () => pagers()[0].querySelector('div')!.textContent!.replace(/\s/g, ' ')
const onPage = (text: string | RegExp) => waitFor(() => expect(place()).toMatch(text))
/** The older page of the two gas days; the weekday is in the language of dayjs. */
const HOURS_14 = /^14\.12\.2026, ..2 з 2$/
const arrow = (name: RegExp, i = 0) =>
  within(pagers()[i]).getByRole<HTMLButtonElement>('button', { name })
const older = (i = 0) => userEvent.click(arrow(/^Наступна/, i))
const newer = () => userEvent.click(arrow(/^Попередня/))
const pickSize = (n: string) =>
  userEvent.selectOptions(within(pagers()[0]).getByRole('combobox'), n)
const asked = (endpoint = '/sys/paged/') =>
  back.get.mock.calls.filter(([e]) => e === endpoint).map(([, p]) => p as Record<string, unknown>)
const settled = () => waitFor(() => expect(client.isFetching()).toBe(0))

/** A list opened by its address, once the archive has been put underneath. */
async function openList(path = DAY) {
  const r = open(path)
  await screen.findByRole('button', { name: /^Назад до/ })
  await waitFor(() => expect(rows().length).toBeGreaterThan(0))
  return r
}
const openSummary = async () => {
  await userEvent.click(await screen.findByRole('button', { name: /Підсумок$/ }))
  return within(await screen.findByRole('dialog'))
}

describe('the pages of a list', () => {
  it('are of 50 rows, newest first, loaded one by one', async () => {
    await openList()
    await rowCount(50)
    expect(mainText()).toContain('7 648 записів')
    expect(place()).toBe('1–501 з 153')
    expect(arrow(/^Попередня/).disabled).toBe(true)
    const newest = rows()[0].textContent
    await older()
    await onPage('51–1002 з 153')
    await settled()
    expect(rows()[0].textContent! < newest!).toBe(true)
    expect(asked().map((p) => [p.skip, p.limit, p.order_by, p.order_dir])).toEqual([
      [0, 50, 'period', 'desc'],
      [50, 50, 'period', 'desc'],
    ])
    await newer()
    await onPage('1–501 з 153')
    await waitFor(() => expect(rows()[0].textContent).toBe(newest))
    expect(asked('/sys/')).toEqual([])
  })

  it('hold every event once, up to a short last page', async () => {
    back.db.alarms = back.db.alarms.slice(0, 120)
    await openList()
    const seen = rows().map((x) => x.textContent)
    for (const [text, n] of [
      ['51–1002 з 3', 50],
      ['101–1203 з 3', 20],
    ] as const) {
      await older(1)
      await onPage(text)
      await rowCount(n)
      await settled()
      seen.push(...rows().map((x) => x.textContent))
    }
    expect(new Set(seen).size).toBe(120)
    expect(seen).toEqual([...seen].sort().reverse())
    expect(pagers().map((_, i) => arrow(/^Наступна/, i).disabled)).toEqual([true, true])
  })

  it('come in 10, 50 and 100; the choice keeps the place and is remembered', async () => {
    const r = await openList()
    const select = within(pagers()[0]).getByRole('combobox')
    expect([...select.children].map((o) => o.textContent)).toEqual(['10', '50', '100'])
    await older()
    await onPage('51–1002 з 153')
    await pickSize('10')
    await onPage('51–606 з 765')
    await rowCount(10)
    await pickSize('100')
    await onPage('1–1001 з 77')
    await rowCount(100)
    await act(() => r.navigate('/m/archive/edit?line=1&from=2026-12-14&to=2026-12-14'))
    await waitFor(() => expect(asked('/edit/paged/').at(-1)).toMatchObject({ limit: 100 }))
    // The archive has page sizes of its own.
    expect(useMobileStore.getState().pageUnits).toEqual({ daily: 'month', hourly: 'day' })
  })

  it.each([
    [10, false, 1],
    [11, true, 1],
    [50, true, 1],
    [51, true, 2],
  ])('of %i events: the sizes are offered %s, pagers %i', async (n, offered, count) => {
    back.db.alarms = back.db.alarms.slice(0, n)
    await openList()
    const shown = screen.queryAllByRole('navigation', { name: 'Розмір сторінки' })
    expect(shown).toHaveLength(offered ? count : 0)
  })

  it('give way to the last one when there are fewer events than before', async () => {
    back.db.alarms = back.db.alarms.slice(0, 120)
    await openList()
    await older()
    await onPage('51–1002 з 3')
    await settled()
    await older()
    await onPage('101–1203 з 3')
    back.db.alarms = back.db.alarms.slice(0, 60)
    await userEvent.click(screen.getByRole('button', { name: 'Оновити' }))
    await onPage('51–602 з 2')
    await rowCount(10)
    back.db.alarms = []
    await userEvent.click(screen.getByRole('button', { name: 'Оновити' }))
    expect(await screen.findByText('Аварій за цей час немає')).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Розмір сторінки' })).toBeNull()
  })

  it('stay where they are when new events arrive', async () => {
    await openList()
    await older()
    await onPage('51–1002 з 153')
    await settled()
    back.db.alarms = [...back.db.alarms, '2026-12-15T06:59:58', '2026-12-15T06:59:59']
    back.db.lastPeriod = '2026-12-16T13:00:00'
    await act(() => client.invalidateQueries({ queryKey: ['hourly-last-period'] }))
    await waitFor(() => expect(mainText()).toContain('7 650 записів'))
    expect(place()).toBe('51–1002 з 153')
  })

  it('keep the rows on screen while the next one loads, and say nothing of none', async () => {
    await openList()
    const real = back.get.getMockImplementation()!
    let release = () => {}
    back.get.mockImplementation(async (e, p) => {
      if (e === '/sys/paged/') await new Promise<void>((done) => (release = done))
      return real(e, p)
    })
    const before = rows().map((x) => x.textContent)
    await older()
    await onPage('51–1002 з 153')
    expect(rows().map((x) => x.textContent)).toEqual(before)
    expect(screen.getByRole('list')).toHaveAttribute('aria-busy', 'true')
    expect(mainText()).not.toMatch(/немає/)
    await act(async () => release())
    await waitFor(() => expect(screen.getByRole('list')).toHaveAttribute('aria-busy', 'false'))
    expect(rows()[0].textContent).not.toBe(before[0])
  })

  it.each([
    [500, 'Помилка завантаження даних'],
    [null, 'Немає звʼязку із сервером'],
  ])('failing with %s: says so, can be retried or left', async (status, text) => {
    await openList()
    back.db.failing.set('/sys/', status)
    await older()
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(rows()).toHaveLength(0)
    expect(place()).toBe('51–1002 з 153')
    expect(mainText()).toContain('7 648 записів')
    await newer()
    await rowCount(50)
    expect(place()).toBe('1–501 з 153')
    await older()
    await screen.findByText(text)
    back.db.failing.clear()
    await userEvent.click(screen.getByRole('button', { name: 'Повторити' }))
    await rowCount(50)
    expect(place()).toBe('51–1002 з 153')
  })

  it('are found as they were left; a list opened anew starts from the newest', async () => {
    const r = await openList()
    await older()
    await onPage('51–1002 з 153')
    await settled()
    const main = screen.getByRole('main')
    main.scrollTop = 4321
    main.dispatchEvent(new Event('scroll'))
    await act(() => r.navigate('/overview'))
    await act(() => r.navigate(-1))
    await onPage('51–1002 з 153')
    expect(screen.getByRole('main').scrollTop).toBe(4321)
    await act(() => r.navigate('/overview'))
    await act(() => r.navigate(DAY))
    await onPage('1–501 з 153')
    expect(screen.getByRole('main').scrollTop).toBe(0)
  })

  it('draw no row again for the menu or a new hour', async () => {
    await openList()
    const draws = vi.mocked(format.dayMonth)
    expect(draws.mock.calls.length).toBeGreaterThanOrEqual(50)
    draws.mockClear()
    await userEvent.click(screen.getByRole('button', { name: 'Меню' }))
    await screen.findByRole('dialog')
    const before = asked().length
    back.db.lastPeriod = '2026-12-16T13:00:00'
    await act(() => client.invalidateQueries({ queryKey: ['hourly-last-period'] }))
    await waitFor(() => expect(asked().length).toBeGreaterThan(before))
    await settled()
    expect(draws).not.toHaveBeenCalled()
  })
})

describe('from the summary of a period', () => {
  // The daily archive has one record, of the 14th.
  const SCATTERED = [
    '2026-12-01T06:59:59', // the gas day before the period
    '2026-12-01T07:00:00',
    '2026-12-05T12:00:00',
    '2026-12-14T09:10:00',
    '2026-12-14T09:20:00',
    '2026-12-16T06:59:59',
    '2026-12-16T07:00:00', // the gas day after it
  ]

  it('daily: counts the events of days without a record, and lists as many', async () => {
    back.db.alarms = SCATTERED
    const r = open(DAILY)
    const main = await screen.findByRole('main')
    const card = await openSummary()
    main.scrollTop = 123
    main.dispatchEvent(new Event('scroll'))
    const alarms = await card.findByRole('button', { name: /^Аварії\s*5$/ })
    expect(card.queryByRole('button', { name: /^Зміни/ })).toBeNull()
    expect(card.getByText('Зміни')).toBeInTheDocument()
    await userEvent.click(alarms)
    await arrived(r, 'archive/sys')
    await rowCount(5)
    expect(mainText()).toContain('Аварії · 01.12 – 15.12.2026')
    expect(mainText()).toContain('07:00–07:00 · 5 записів')

    await userEvent.click(screen.getByRole('button', { name: 'Назад до підсумку' }))
    await arrived(r, 'archive/daily')
    expect(within(await screen.findByRole('dialog')).getByText('Аварії')).toBeInTheDocument()
    expect(screen.getByRole('main', { hidden: true }).scrollTop).toBe(123)
    await act(() => r.navigate(-1))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(where(r)).toBe(DAILY.replace('/m/', ''))
  })

  it('hourly: the same, back to the same page with the system Back', async () => {
    back.db.hourly = hoursUpTo(1, '2026-12-16T06', 48, () => ({ volume: 1, pressure: 5 })).filter(
      (h) => h.period !== '2026-12-14T09:00:00',
    )
    back.db.edits = SCATTERED
    const r = open(HOURLY)
    await screen.findByRole('button', { name: /Підсумок$/ })
    await older()
    await onPage(HOURS_14)
    // Two in the hour without a record and one in the last hour of the period.
    const card = await openSummary()
    await userEvent.click(await card.findByRole('button', { name: /^Зміни\s*3$/ }))
    await arrived(r, 'archive/edit')
    await rowCount(3)
    expect(mainText()).toContain('Зміни · 14.12 – 15.12.2026')
    expect(screen.getByRole('button', { name: 'Годинний' })).toHaveAttribute('aria-current', 'page')
    await act(() => r.navigate(-1))
    await arrived(r, 'archive/hourly')
    await screen.findByRole('dialog')
    await act(() => r.navigate(-1))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(place()).toMatch(HOURS_14)
  })

  it('a number that could not be loaded is unknown, and still opens the list', async () => {
    back.db.failing.set('/sys/paged/', 500)
    const r = open(DAILY)
    const card = await openSummary()
    const unknown = await card.findByRole('button', { name: /^Аварії\s*—$/ })
    expect(card.getByRole('note')).toHaveTextContent('кількість невідома')
    back.db.failing.clear()
    await userEvent.click(unknown)
    await arrived(r, 'archive/sys')
    await rowCount(50)
  })

  it('a number on its way is not a 0 and not the number of another period', async () => {
    const real = back.get.getMockImplementation()!
    back.get.mockImplementation((e, p) =>
      e === '/sys/paged/' ? new Promise(() => {}) : real(e, p),
    )
    open(DAILY)
    const card = await openSummary()
    expect(await card.findByRole('button', { name: /^Аварії\s*…$/ })).toBeInTheDocument()
  })

  it('15 months: the list of the whole period, a page at a time', async () => {
    back.db.daily = [
      { line_id: 1, period: '2025-10-01', volume: 1, pressure: 5 },
      { line_id: 1, period: '2026-12-14', volume: 1, pressure: 5 },
    ]
    back.db.alarms = Array.from({ length: 450 }, (_, i) =>
      new Date(Date.UTC(2025, 9, 1, 12) + i * 864e5).toISOString().slice(0, 19),
    ).filter((x) => x < '2026-12-16T07')
    const n = back.db.alarms.length
    const r = open('/m/archive/daily?line=1&from=2025-10-01&to=2026-12-15')
    const card = await openSummary()
    await userEvent.click(await card.findByRole('button', { name: new RegExp(`^Аварії\\s*${n}$`) }))
    await arrived(r, 'archive/sys')
    await rowCount(50)
    expect(mainText()).toContain('01.10.25 – 15.12.26')
    expect(asked().every((p) => p.limit === 50)).toBe(true)
    expect(asked('/sys/')).toEqual([])
  })

  it.each([
    ['sys?line=1&from=2025-10-01&to=2026-12-15', 'добового', 'archive/daily'],
    ['sys?line=1&from=2025-10-01T07&to=2026-12-16T06', 'годинного', 'archive/hourly'],
  ])('%s opened by its address has that period behind it', async (path, name, under) => {
    const r = await openList(`/m/archive/${path}`)
    expect(mainText()).toContain('01.10.25 – 15.12.26')
    await userEvent.click(screen.getByRole('button', { name: `Назад до ${name} архіву` }))
    await arrived(r, under)
    const q = new URLSearchParams(r.state.location.search)
    expect([q.get('from'), q.get('to')]).toEqual(['2025-10-01', '2026-12-15'])
  })

  it('a line of another kind has no such numbers', async () => {
    const dpd = { ...LINE, kind: 'dpd', name: 'ДПД 1' } as LineMeta
    back.db.lines = []
    back.db.dpdLines = [{ id: 1, name: 'ДПД 1', lumg_id: 10, branch_id: 1 }]
    back.db.dailyDpd = back.db.daily
    useSelectionStore.setState({ lineMeta: dpd })
    open(DAILY)
    const card = await openSummary()
    expect(card.queryByText('Аварії')).toBeNull()
    expect(asked()).toEqual([])
  })
})

describe('a line taken from the user while its list is open', () => {
  const lose = async () => {
    back.db.lines = []
    await act(() => client.invalidateQueries({ queryKey: TOPOLOGY_KEYS.tree }))
  }
  const toList = async () => {
    const r = open(DAILY)
    const card = await openSummary()
    await userEvent.click(await card.findByRole('button', { name: /^Аварії/ }))
    await arrived(r, 'archive/sys')
    await rowCount(50)
    return r
  }

  it.each([false, true])('leaves the way back as it was, the menu open: %s', async (menu) => {
    const r = await toList()
    if (menu) {
      await userEvent.click(screen.getByRole('button', { name: 'Меню' }))
      await screen.findByRole('dialog')
    }
    await lose()
    await arrived(r, 'archive/daily')
    await waitFor(() =>
      expect(r.state.location.state).toEqual({ trail: [{ screen: 'daily', at: 'summary' }] }),
    )
    const { key } = r.state.location
    await userEvent.click(await screen.findByRole('button', { name: 'Назад до підсумку' }))
    await waitFor(() => expect(r.state.location.key).not.toBe(key))
    // The archive with its summary, and not the list once more.
    expect(where(r)).toBe(DAILY.replace('/m/', ''))
    expect(r.state.location.state).toEqual({ sheet: { k: 'summary' } })
  })
})

it('the overview has no way back, though the screen it was reached from had', async () => {
  const r = open('/m/archive/daily?line=1&from=2026-12-01&to=2026-12-15')
  await userEvent.click(await screen.findByRole('button', { name: /^14\.12/ }))
  const sheet = within(await screen.findByRole('dialog'))
  await userEvent.click(sheet.getByRole('button', { name: /^Об.єм/ }))
  expect(await screen.findByRole('button', { name: /^Назад до 14\.12/ })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Огляд' }))
  await waitFor(() => expect(where(r)).toBe('overview'))
  // The trail is still there: what is tested is that it is not shown.
  expect((r.state.location.state as { trail: unknown[] }).trail).toHaveLength(1)
  expect(screen.queryByRole('button', { name: /^Назад/ })).toBeNull()
})
