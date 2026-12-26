/**
 * Edges of the feedback round: what trimming may and may not hide, lists as
 * long as their counters, the way back at any depth, and addresses and answers
 * that go wrong. In-memory backend, real router and history.
 */
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider, type InitialEntry } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays } from '@/domain/commercialDay'
import { LanguageProvider } from '@/locales/LanguageContext'
import { useSelectionStore, type LineMeta } from '@/store/selectionStore'
import { browserStubs, fakeBackend, hoursUpTo, type Row } from '@/test/fakeBackend'
import { MobileApp } from './MobileApp'
import { useMobileStore } from './mobileStore'

vi.mock('@/features/auth/UserContext', () => ({
  useUser: () => ({ user: { username: 'op', role: 'viewer' }, logout: vi.fn() }),
}))
vi.setConfig({ testTimeout: 20_000 })
// The first screen of the file is drawn cold: over a second on a busy machine.
configure({ asyncUtilTimeout: 5_000 })

const LOW: LineMeta = {
  kind: 'physical',
  name: 'Нитка 1',
  meter: false,
  is_high_pressure: false,
  pressure_unit: 'кгс/см²',
  dp_unit: 'кгс/м²',
}
let back: ReturnType<typeof fakeBackend>

/** A daily record; with `empty`, one that has no values. */
const day = (period: string, line_id = 1, empty = false) =>
  ({ line_id, period, volume: empty ? null : 100, pressure: empty ? null : 5 }) as unknown as Row
const days = (from: string, to: string, line = 1) => {
  const out: Row[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(day(d, line))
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
  const hours = (line: number) =>
    hoursUpTo(line, '2026-12-16T12', 24 * 10, () => ({ volume: 100, pressure: 5 }))
  back.db.hourly = [...hours(1), ...hours(2)]
  back.db.daily = [...days('2026-10-01', '2026-12-15'), ...days('2026-10-01', '2026-12-15', 2)]
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function open(entries: InitialEntry | InitialEntry[], staleTime = 0) {
  useSelectionStore.getState().selectLine(1, LOW)
  const list = Array.isArray(entries) ? entries : [entries]
  const router = createMemoryRouter(
    [
      { path: '/m/*', element: <MobileApp /> },
      { path: '*', element: <div>desktop</div> },
    ],
    { initialEntries: list, initialIndex: list.length - 1 },
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime } } })
  render(
    <MantineProvider>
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

const textOf = (el: Element) => (el.textContent ?? '').replace(/\s/g, ' ')
const mainText = () => textOf(screen.getByRole('main', { hidden: true }))
const summary = () => screen.findByRole('button', { name: /Підсумок$/ })
const tap = async (name: string | RegExp) =>
  userEvent.click(await screen.findByRole('button', { name }))
const openRow = async (name: RegExp, nth = 0) => {
  await summary()
  await userEvent.click(screen.getAllByRole('button', { name })[nth])
  return within(await screen.findByRole('dialog'))
}
const where = (r: Router) => r.state.location.pathname.replace('/m/', '')
const arrived = (r: Router, path: string) => waitFor(() => expect(where(r)).toBe(path))
const query = (r: Router) => Object.fromEntries(new URLSearchParams(r.state.location.search))
const systemBack = (r: Router) => act(() => r.navigate(-1))
const listed = async (name: string) =>
  within(await screen.findByRole('list', { name }))
    .getAllByRole('listitem')
    .map(textOf)
const labels = () =>
  within(screen.getByRole('main'))
    .getAllByRole('button')
    .flatMap((b) => {
      const cell = b.firstElementChild?.firstElementChild?.firstChild?.textContent ?? ''
      return /^(\d\d:00|\d\d\.\d\d(\.\d\d)?)$/.test(cell) ? [cell] : []
    })

const DAILY = '/m/archive/daily?line=1&from=2026-12-01&to=2026-12-15'

describe('trimming to the records', () => {
  it('shows a period with one record as that record', async () => {
    back.db.daily = [day('2026-12-07')]
    open(DAILY)
    expect(await summary()).toHaveTextContent('1 з 1')
    expect(labels()).toEqual(['07.12'])
    expect(mainText()).not.toContain('немає даних')
  })

  it('counts records whose values are empty, at both ends too', async () => {
    back.db.daily = [day('2026-12-03', 1, true), day('2026-12-05'), day('2026-12-09', 1, true)]
    open(DAILY)
    expect(await summary()).toHaveTextContent('3 з 7')
    expect(labels()).toEqual(['09.12', '05.12', '03.12'])
    expect(mainText()).toContain('06.12–08.12')
    expect(mainText().match(/немає даних/g)).toHaveLength(2)
  })

  it('of the 25-hour day keeps both passes of 03:00 when the records end there', async () => {
    const rows = hoursUpTo(1, '2026-10-25T03', 21, () => ({ volume: 1, pressure: 5 }))
    back.db.hourly = [...rows, { ...rows[20], volume: 2 }]
    open('/m/archive/hourly?line=1&from=2026-10-24&to=2026-10-24')
    expect(await summary()).toHaveTextContent('21 з 21')
    expect(labels()).toHaveLength(22)
    expect(labels().slice(0, 3)).toEqual(['03:00', '03:00', '02:00'])
  })

  it('of the 23-hour day sees no hole at the skipped hour, and the real one beside it', async () => {
    back.db.hourly = hoursUpTo(1, '2026-03-29T06', 24, () => ({ volume: 1, pressure: 5 })).filter(
      (r) => !/T0[34]/.test(r.period),
    )
    open('/m/archive/hourly?line=1&from=2026-03-28&to=2026-03-28')
    expect(await summary()).toHaveTextContent('22 з 23')
    expect(mainText()).toContain('04:00 · немає даних (1')
  })
})

describe('the list is as long as its counter', () => {
  it('for both passes of the repeated October hour', async () => {
    const rows = hoursUpTo(1, '2026-10-25T06', 24, () => ({ volume: 1, pressure: 5 }))
    const i = rows.findIndex((r) => r.period.includes('T03'))
    back.db.hourly = [...rows.slice(0, i + 1), { ...rows[i] }, ...rows.slice(i + 1)]
    back.db.alarms = ['2026-10-25T02:59:59', '2026-10-25T03:00:00', '2026-10-25T03:59:59']
    const r = open('/m/archive/hourly?line=1&from=2026-10-24&to=2026-10-24')
    for (const pass of [0, 1]) {
      const row = await openRow(/^03:00/, pass)
      await userEvent.click(row.getByRole('button', { name: /^Аварії\s*2$/ }))
      await arrived(r, 'archive/sys')
      expect(await listed('Аварії')).toHaveLength(2)
      await tap('Назад до 25.10.2026 03:00')
      await arrived(r, 'archive/hourly')
      await systemBack(r)
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }
  })

  it.each([
    ['06:00', '2026-12-14', '06:59:59'],
    ['07:00', '2026-12-15', '07:00:00'],
  ])('for the hour %s at the turn of the gas day', async (hour, gasDay, moment) => {
    back.db.edits = ['2026-12-15T06:59:59', '2026-12-15T07:00:00']
    open(`/m/archive/hourly?line=1&from=${gasDay}&to=${gasDay}`)
    const row = await openRow(new RegExp(`^${hour}`))
    await userEvent.click(row.getByRole('button', { name: /^Зміни\s*1$/ }))
    const list = await listed('Зміни')
    expect(list).toHaveLength(1)
    expect(list[0]).toContain(moment)
  })

  it('after a refresh of the archive has brought one more event', async () => {
    back.db.alarms = ['2026-12-14T09:10:00']
    // As long as the application takes an answer for fresh (lib/queryClient).
    const r = open(DAILY, 30_000)
    await userEvent.click((await openRow(/^14\.12/)).getByRole('button', { name: /^Аварії\s*1$/ }))
    expect(await listed('Аварії')).toHaveLength(1)
    await systemBack(r)
    await arrived(r, 'archive/daily')
    await systemBack(r)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    back.db.alarms.push('2026-12-14T10:10:00')
    await tap('Оновити')
    await waitFor(() => expect(screen.getAllByLabelText('Аварії: 2').length).toBeGreaterThan(0))
    await userEvent.click((await openRow(/^14\.12/)).getByRole('button', { name: /^Аварії\s*2$/ }))
    await arrived(r, 'archive/sys')
    await waitFor(async () => expect(await listed('Аварії')).toHaveLength(2))
  })
})

describe('the way back', () => {
  const toHours = async (r: Router) => {
    await userEvent.click((await openRow(/^14\.12/)).getByRole('button', { name: /^Об.єм/ }))
    await arrived(r, 'archive/hourly')
    await summary()
  }
  const onDaySheet = async (r: Router) => {
    await arrived(r, 'archive/daily')
    expect(query(r)).toMatchObject({ line: '1', from: '2026-12-01', to: '2026-12-15' })
    expect(await screen.findByRole('dialog')).toHaveTextContent('14.12.2026')
  }
  /** Over the overview, so that one step too many or too few shows. */
  const OVER_OVERVIEW: InitialEntry[] = [
    '/m/overview',
    {
      pathname: '/m/archive/daily',
      search: `?${DAILY.split('?')[1]}`,
      state: { trail: [{ screen: 'overview' }] },
    },
  ]

  it('returns to the day after the period was changed in its hours', async () => {
    const r = open(OVER_OVERVIEW)
    await toHours(r)
    await tap('Попередній період')
    await waitFor(() => expect(query(r).from).toBe('2026-12-13'))
    await tap('Назад до 14.12.2026')
    await onDaySheet(r)
    await systemBack(r)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(where(r)).toBe('archive/daily')
    await systemBack(r)
    await arrived(r, 'overview')
  })

  it('returns to the day of the first line after another was picked in its hours', async () => {
    const r = open(OVER_OVERVIEW)
    await toHours(r)
    await userEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: /Нитка 1/ }))
    const picker = await screen.findByRole('dialog')
    await userEvent.click(await within(picker).findByRole('button', { name: /Нитка 2/ }))
    await waitFor(() => expect(query(r).line).toBe('2'))
    await systemBack(r)
    await onDaySheet(r)
    await waitFor(() =>
      expect(textOf(screen.getByRole('banner', { hidden: true }))).toContain('Нитка 1'),
    )
    await systemBack(r)
    await systemBack(r)
    await arrived(r, 'overview')
  })

  it('works on after a reload three screens deep', async () => {
    back.db.alarms = ['2026-12-14T09:10:00']
    const r = open(OVER_OVERVIEW)
    const entries = [...OVER_OVERVIEW]
    const note = () => {
      const { pathname, search, state } = r.state.location
      entries.push({ pathname, search, state })
    }
    const day14 = await openRow(/^14\.12/)
    note()
    await userEvent.click(day14.getByRole('button', { name: /^Об.єм/ }))
    await arrived(r, 'archive/hourly')
    note()
    const hour = await openRow(/^09:00/)
    note()
    await userEvent.click(hour.getByRole('button', { name: /^Аварії\s*1$/ }))
    await arrived(r, 'archive/sys')
    note()

    cleanup()
    useMobileStore.setState(useMobileStore.getInitialState(), true)
    const again = open(structuredClone(entries))
    expect(await listed('Аварії')).toHaveLength(1)
    await tap('Назад до 14.12.2026 09:00')
    await arrived(again, 'archive/hourly')
    expect(await screen.findByRole('dialog')).toHaveTextContent('14.12.2026 09:00')
    await systemBack(again)
    await systemBack(again)
    await onDaySheet(again)
    await systemBack(again)
    await systemBack(again)
    await arrived(again, 'overview')
  })

  it('reaches the day after a switch of tabs on its alarms', async () => {
    back.db.alarms = ['2026-12-14T09:10:00']
    const r = open(OVER_OVERVIEW)
    await userEvent.click((await openRow(/^14\.12/)).getByRole('button', { name: /^Аварії\s*1$/ }))
    await arrived(r, 'archive/sys')
    await tap('Годинний')
    await arrived(r, 'archive/hourly')
    await summary()
    await systemBack(r)
    await onDaySheet(r)
    await systemBack(r)
    await systemBack(r)
    await arrived(r, 'overview')
  })

  it('is one step after a double tap on a counter', async () => {
    back.db.alarms = ['2026-12-14T09:10:00']
    const r = open(OVER_OVERVIEW)
    const button = (await openRow(/^14\.12/)).getByRole('button', { name: /^Аварії\s*1$/ })
    act(() => {
      fireEvent.click(button)
      fireEvent.click(button)
    })
    await arrived(r, 'archive/sys')
    await listed('Аварії')
    await systemBack(r)
    await onDaySheet(r)
  })
})

describe('an address that is wrong', () => {
  it.each([
    ['no period', ''],
    ['an hour that does not exist', '&from=2026-12-14T24&to=2026-12-14T24'],
    ['a day and an hour', '&from=2026-12-14&to=2026-12-14T05'],
    ['an empty end', '&from=2026-12-14&to='],
    ['minutes', '&from=2026-12-14T05:30&to=2026-12-14T05:30'],
  ])('with %s opens the archive of its line', async (_name, qs) => {
    const r = open(`/m/archive/edit?line=2${qs}`)
    await arrived(r, 'archive/daily')
    await summary()
    expect(query(r).line).toBe('2')
    expect(textOf(screen.getByRole('banner'))).toContain('Нитка 2')
  })

  it('puts reversed ends right', async () => {
    back.db.alarms = ['2026-12-13T09:10:00', '2026-12-14T09:10:00']
    open('/m/archive/sys?line=1&from=2026-12-14&to=2026-12-13')
    expect(await listed('Аварії')).toHaveLength(2)
  })

  // The archives answer a line outside the tree with the picker. Showing the
  // line opened last instead would pass its data for the one asked about.
  it.each(['daily', 'sys'])('of a line outside the tree shows no other line: %s', async (path) => {
    const r = open(`/m/archive/${path}?line=999&from=2026-12-14&to=2026-12-14`)
    await arrived(r, 'archive/daily')
    await waitFor(() => expect(mainText()).toMatch(/Нитка|Підсумок/))
    expect(textOf(screen.getByRole('banner'))).not.toContain('Нитка 1')
    expect(screen.queryByRole('button', { name: /Підсумок$/ })).toBeNull()
  })
})

describe('a list that could not be loaded', () => {
  const SYS = '/m/archive/sys?line=1&from=2026-12-14&to=2026-12-14'
  const NONE = /за цей час немає/

  it.each([403, 404])('with %i is an error, not an empty one', async (status) => {
    back.db.failing.set('/sys/', status)
    open(SYS)
    expect(await screen.findByText('Помилка завантаження даних')).toBeInTheDocument()
    expect(screen.queryByText(NONE)).toBeNull()
  })

  it('says so when the line itself could not be looked up', async () => {
    back.db.failing.set('/', null)
    open('/m/archive/sys?line=2&from=2026-12-14&to=2026-12-14')
    expect(await screen.findByText('Немає звʼязку із сервером')).toBeInTheDocument()
    expect(screen.queryByText(NONE)).toBeNull()
  })

  it('says so above a list that was empty before the connection was lost', async () => {
    open(SYS)
    await screen.findByText(NONE)
    vi.setSystemTime(new Date(2026, 11, 16, 13, 35))
    back.db.failing.set('/', null)
    await tap('Оновити')
    expect(await screen.findByText('Немає звʼязку із сервером')).toBeInTheDocument()
  })

  it('keeps the events already shown under the notice', async () => {
    back.db.alarms = ['2026-12-14T09:10:00']
    open(SYS)
    expect(await listed('Аварії')).toHaveLength(1)
    vi.setSystemTime(new Date(2026, 11, 16, 13, 35))
    back.db.failing.set('/sys/', 500)
    await tap('Оновити')
    expect(await screen.findByText('Помилка завантаження даних')).toBeInTheDocument()
    expect(await listed('Аварії')).toHaveLength(1)
  })
})
