/**
 * The phone archives end to end, over an in-memory backend: the numbers must be
 * the desktop's, and holes, stale lines and lost connections must be told apart.
 * Desktop numbers come from the desktop's own hook, columns and totals.
 */
import { render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { columnValues, fold } from '@/domain/aggregate'
import { commercialHourlyRange } from '@/domain/commercialDay'
import { inOneUnit, reportedUnit, useArchiveData } from '@/features/archive/useArchiveData'
import { LanguageProvider } from '@/locales/LanguageContext'
import { useSelectionStore, type LineMeta } from '@/store/selectionStore'
import { browserStubs, fakeBackend, hoursUpTo } from '@/test/fakeBackend'
import { nf } from './format'
import { MobileApp } from './MobileApp'
import { useMobileStore } from './mobileStore'

vi.mock('@/features/auth/UserContext', () => ({
  useUser: () => ({ user: { username: 'op', role: 'viewer' }, logout: vi.fn() }),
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
const RING: LineMeta = { kind: 'virtual', name: 'Кільце 1' }

let back: ReturnType<typeof fakeBackend>
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

beforeAll(browserStubs)
beforeEach(() => {
  // Only the clock is fake: timers and promises stay real.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 16, 13, 30) })
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  useMobileStore.setState(useMobileStore.getInitialState(), true)
  useSelectionStore.setState({ branchId: 1, lineId: null, lineMeta: null })
  back = fakeBackend()
  back.db.lastPeriod = '2026-12-16T12:00:00'
  // The lines the tests open, as the topology describes them.
  back.db.lines = [{ id: 1, lumg_id: 10, gas_volume_calc_id: 100, ...LOW } as never]
  back.db.dpdLines = [{ id: 7, lumg_id: 10, branch_id: 1, ...DPD }]
  back.db.virtual = [{ id: 9, lumg_id: 10, branch_id: 1, ...RING }]
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function openArchive(path: string, id: number, meta: LineMeta) {
  useSelectionStore.getState().selectLine(id, meta)
  const client = newClient()
  const router = createMemoryRouter(
    [
      { path: '/m/*', element: <MobileApp /> },
      { path: '*', element: <div>desktop</div> },
    ],
    { initialEntries: [path] },
  )
  render(
    <MantineProvider>
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <RouterProvider router={router} />
        </LanguageProvider>
      </QueryClientProvider>
    </MantineProvider>,
  )
  return { client, router }
}

/** The rows the desktop archive page works with for the same gas days. */
async function desktopRows(
  type: 'daily' | 'hourly',
  id: number,
  meta: LineMeta,
  from: string,
  to: string,
) {
  const win = commercialHourlyRange(from, to)
  // ArchivePage widens an hourly period to the hours of the gas days.
  const range =
    type === 'hourly'
      ? { fromDate: win.from.replace('T', ' '), toDate: win.to.replace('T', ' ') }
      : { fromDate: from, toDate: to }
  const client = newClient()
  const { result } = renderHook(
    () => useArchiveData({ lineId: id, meta, type, range, enabled: true }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  )
  await waitFor(() => expect(result.current.data).toBeDefined())
  return result.current.data!
}

const textOf = (el: Element) => (el.textContent ?? '').replace(/\s/g, ' ')
const plain = (s: string) => s.replace(/\s/g, ' ')
/** The card with the total of the period. */
const summaryCard = async () => screen.findByRole('button', { name: /Підсумок$/ })
/** Rows of the table in the order they are shown, as text. */
const rowTexts = () =>
  within(screen.getByRole('main'))
    .getAllByRole('button')
    .map(textOf)
    // '07:00…' or '15.12' with its weekday; the period button has a year or a dash.
    .filter((x) => /^\d\d(:\d\d|\.\d\d[^\d.\s–])/.test(x))

const ONE_DAY = '/m/archive/hourly?from=2026-12-15&to=2026-12-15'

describe('the same numbers as on the desktop', () => {
  beforeEach(() => {
    back.db.hourly = hoursUpTo(1, '2026-12-16T12', 72, (i) => ({
      volume: 100.125 + i,
      pressure: 5 + i / 100,
      w_volume_dp: 400,
      temperature: 10,
      density: 0.7,
    }))
  })

  it('total and coverage of a gas day', async () => {
    openArchive(ONE_DAY, 1, LOW)
    const rows = await desktopRows('hourly', 1, LOW, '2026-12-15', '2026-12-15')
    const total = fold(columnValues(rows, 'volume'), 'sum')!
    const card = textOf(await summaryCard())
    expect(rows).toHaveLength(24)
    expect(card).toContain(plain(nf(total, 0)))
    expect(card).toContain('24 з 24')
    expect(card).toContain('Без пропусків')
  })

  it('output pressure of a low-pressure orifice line', async () => {
    openArchive(ONE_DAY, 1, LOW)
    await userEvent.click((await summaryCard()).closest('button')!)
    const rows = await desktopRows('hourly', 1, LOW, '2026-12-15', '2026-12-15')
    const max = fold(columnValues(rows, 'output_pressure'), 'max')!
    const sheet = await screen.findByRole('dialog')
    expect(textOf(sheet)).toContain('Тиск вих.')
    expect(textOf(sheet)).toContain(nf(max, 2))
  })

  it('alarm and intervention counters of the hours of one gas day', async () => {
    back.db.alarms = ['2026-12-15T09:10:00', '2026-12-15T09:40:00', '2026-12-15T22:05:00']
    back.db.edits = ['2026-12-15T10:15:00']
    const desktop = await desktopRows('hourly', 1, LOW, '2026-12-15', '2026-12-15')
    const alarms = fold(columnValues(desktop, 'sys_counts'), 'sum')
    expect(alarms).toBe(3)

    openArchive(ONE_DAY, 1, LOW)
    await summaryCard()
    expect(screen.queryAllByLabelText(/^Аварії: /).map((x) => x.textContent)).toEqual(['1', '2'])
    expect(screen.queryAllByLabelText(/^Зміни: /).map((x) => x.textContent)).toEqual(['1'])
  })

  it('a ДПД line whose unit changed inside the period', async () => {
    back.db.hourlyDpd = hoursUpTo(7, '2026-12-16T06', 24, (i) => ({
      volume: 2,
      pressure: i < 12 ? 2 : 0.1961,
      press_unit: i < 12 ? 'кгс/см3' : 'МПа',
      temperature: 5,
    }))
    const raw = await desktopRows('hourly', 7, DPD, '2026-12-15', '2026-12-15')
    const unit = reportedUnit(raw)!
    expect(unit).toBe('МПа')
    const desktop = inOneUnit(raw, unit, unit)

    openArchive(ONE_DAY, 7, DPD)
    await summaryCard()
    expect(screen.getByRole('button', { name: /^Одиниці.*МПа|МПа$/ })).toBeInTheDocument()
    expect(rowTexts().at(-1)).toContain(nf(desktop[0].pressure, 2))

    // And in the unit the reader picks: 0,1961 МПа is 2,00 кгс/см².
    await userEvent.click(screen.getByRole('button', { name: /МПа$/ }))
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'кгс/см²' }),
    )
    await waitFor(() => expect(rowTexts()[0]).toContain('2,00'))
  })

  it('a virtual line, daily: volumes only, in both the total and the table', async () => {
    back.db.dailyVirtual = ['2026-12-13', '2026-12-14', '2026-12-15'].map((period, i) => ({
      line_id: 9,
      period,
      volume: 1000.4 + i,
    }))
    openArchive('/m/archive/daily?from=2026-12-13&to=2026-12-15', 9, RING)
    const card = textOf(await summaryCard())
    expect(card).toContain(plain(nf(3004.2, 0)))
    expect(card).toContain('3 з 3')
    expect(rowTexts().map((x) => x.slice(0, 5))).toEqual(['15.12', '14.12', '13.12'])
    expect(screen.queryByText('Тиск')).toBeNull()
  })
})

describe('holes', () => {
  it('a line that stopped in the middle of the running day', async () => {
    back.db.hourly = hoursUpTo(1, '2026-12-16T09', 3)
    openArchive('/m/archive/hourly', 1, LOW)
    const card = textOf(await summaryCard())
    expect(card).toContain('3 з 3')
    expect(card).toContain('Доба триває')
    expect(card).toContain('Останній запис: 16.12.2026 09:00')
    expect(card).not.toContain('Пропущено')
    expect(textOf(screen.getByRole('main'))).not.toContain('немає даних')
    expect(rowTexts().map((x) => x.slice(0, 5))).toEqual(['09:00', '08:00', '07:00'])
  })

  it('days missing at both ends of a month are left out, a hole between records is not', async () => {
    back.db.daily = [14, 12, 2, 3].map((d) => ({
      line_id: 1,
      period: `2026-12-${String(d).padStart(2, '0')}`,
      volume: 10,
    }))
    openArchive('/m/archive/daily', 1, LOW)
    expect(textOf(await summaryCard())).toContain('4 з 13')
    const text = textOf(screen.getByRole('main'))
    expect(text).toContain('04.12–11.12')
    expect(text).toContain('Записи з 02.12.2026 до 14.12.2026')
    // 13.12 and 04.12–11.12.
    expect(text.match(/немає даних/g)).toHaveLength(2)
    expect(rowTexts().map((x) => x.slice(0, 5))).toEqual(['14.12', '12.12', '03.12', '02.12'])
  })

  it('lets the reader step through an hour that is stored twice', async () => {
    const rows = hoursUpTo(1, '2026-12-15T10', 4, (i) => ({ volume: 10 + i }))
    back.db.hourly = [...rows, { ...rows[1], volume: 99 }]
    openArchive(ONE_DAY, 1, LOW)
    await summaryCard()
    await userEvent.click(screen.getByRole('button', { name: /^07:00/ }))
    const title = () => textOf(screen.getByRole('dialog'))
    for (let i = 0; i < 4; i++)
      await userEvent.click(await screen.findByRole('button', { name: 'Пізніше' }))
    await waitFor(() => expect(title()).toContain('10:00'))
  })
})

describe('states', () => {
  it('an empty answer is "no data", not a failure', async () => {
    openArchive(ONE_DAY, 1, LOW)
    expect(await screen.findByText('Немає даних за обраний період')).toBeInTheDocument()
    expect(screen.queryByText('Повторити')).toBeNull()
  })

  it.each([
    [null, 'Немає звʼязку із сервером'],
    [503, 'Помилка завантаження даних'],
  ])('a failure with status %s says so, and a retry recovers', async (status, title) => {
    back.db.hourly = hoursUpTo(1, '2026-12-16T12', 48)
    back.db.failing.set('/hourly/', status)
    openArchive(ONE_DAY, 1, LOW)
    expect(await screen.findByText(title)).toBeInTheDocument()
    back.db.failing.clear()
    await userEvent.click(screen.getByRole('button', { name: 'Повторити' }))
    expect(textOf(await summaryCard())).toContain('24 з 24')
  })

  it('a failed refresh keeps the table under a banner, and a retry removes it', async () => {
    back.db.hourly = hoursUpTo(1, '2026-12-16T12', 48)
    openArchive(ONE_DAY, 1, LOW)
    await summaryCard()
    vi.setSystemTime(new Date(2026, 11, 16, 13, 35))
    back.db.failing.set('/', null)
    await userEvent.click(screen.getByRole('button', { name: 'Оновити' }))
    expect(await screen.findByText('Немає звʼязку із сервером')).toBeInTheDocument()
    expect(textOf(await summaryCard())).toContain('24 з 24')

    back.db.failing.clear()
    vi.setSystemTime(new Date(2026, 11, 16, 13, 36))
    await userEvent.click(screen.getByRole('button', { name: 'Повторити' }))
    await waitFor(() => expect(screen.queryByText('Немає звʼязку із сервером')).toBeNull())
  })
})

describe('ways between the interfaces', () => {
  it('leaves the last desktop screen alone and remembers «Повна версія»', async () => {
    localStorage.setItem('hlv-last-route', '/reports/accidents')
    back.db.hourly = hoursUpTo(1, '2026-12-16T12', 48)
    const { router } = openArchive(ONE_DAY, 1, LOW)
    await summaryCard()
    expect(localStorage.getItem('hlv-last-route')).toBe('/reports/accidents')
    await userEvent.click(screen.getByRole('button', { name: 'Меню' }))
    await userEvent.click(await screen.findByRole('button', { name: /Повна версія/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/archive/hourly'))
    expect(localStorage.getItem('hlv-ui-version')).toBe('desktop')
  })

  it('opens the line of the address, whatever was selected before', async () => {
    back.db.lines = [
      { id: 1, lumg_id: 10 },
      { id: 2, lumg_id: 10 },
    ].map((l) => ({
      ...l,
      name: `Нитка ${l.id}`,
      gas_volume_calc_id: 100,
    }))
    back.db.hourly = hoursUpTo(2, '2026-12-16T12', 48)
    openArchive('/m/archive/hourly?line=2&from=2026-12-15&to=2026-12-15', 1, LOW)
    await summaryCard()
    expect(textOf(screen.getByRole('banner'))).toContain('Нитка 2')
    expect(useSelectionStore.getState().lineId).toBe(2)
  })
})
