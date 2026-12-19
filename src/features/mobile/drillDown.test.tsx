/**
 * Only dates with data, the direction of the pages, and the way from a record
 * into its hours, alarms and changes and back. Real router and history.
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

const days = (from: string, to: string, missing: (d: string) => boolean = () => false) => {
  const out = []
  for (let d = from; d <= to; d = addDays(d, 1))
    if (!missing(d)) out.push({ line_id: 1, period: d, volume: 100, pressure: 5 })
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
  back.db.lines = [{ id: 1, lumg_id: 10, gas_volume_calc_id: 100, ...LOW } as never]
  back.db.hourly = hoursUpTo(1, '2026-12-16T12', 24 * 10, () => ({ volume: 100, pressure: 5 }))
  back.db.daily = days('2026-10-01', '2026-12-15')
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function open(path: string) {
  useSelectionStore.getState().selectLine(1, LOW)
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

const textOf = (el: Element) => (el.textContent ?? '').replace(/\s/g, ' ')
const mainText = () => textOf(screen.getByRole('main'))
const summary = () => screen.findByRole('button', { name: /Підсумок$/ })
const tab = (name: string) => userEvent.click(screen.getByRole('button', { name }))
const pager = () => screen.getAllByRole('navigation', { name: 'Розмір сторінки' })[0]
const older = () =>
  within(pager()).getByRole<HTMLButtonElement>('button', { name: /^Наступна сторінка/ })

/** The first cell of every data row, newest first: 'HH:00', 'DD.MM' or 'DD.MM.YY'. */
const labels = () =>
  within(screen.getByRole('main'))
    .getAllByRole('button')
    .flatMap((b) => {
      const cell = b.firstElementChild?.firstElementChild?.firstChild?.textContent ?? ''
      return /^(\d\d:00|\d\d\.\d\d(\.\d\d)?)$/.test(cell) ? [cell] : []
    })

/** Walks to the oldest page, reading each. */
async function walk<T>(read: () => T): Promise<T[]> {
  const out = [read()]
  while (!older().disabled) {
    await userEvent.click(older())
    out.push(read())
  }
  return out
}

const sheet = () => screen.findByRole('dialog')
const openRow = async (name: RegExp) => {
  await userEvent.click(await screen.findByRole('button', { name }))
  return within(await sheet())
}
const entries = (name: string) =>
  within(screen.getByRole('list', { name })).getAllByRole('listitem').map(textOf)
const where = (r: ReturnType<typeof open>) => r.state.location.pathname.replace('/m/', '')
const arrived = (r: ReturnType<typeof open>, path: string) =>
  waitFor(() => expect(where(r)).toBe(path))
const DAILY = '/m/archive/daily?line=1&from=2026-10-01&to=2026-12-15'

const query = (r: ReturnType<typeof open>) =>
  Object.fromEntries(new URLSearchParams(r.state.location.search))

describe('only dates with data', () => {
  it('cuts both ends of the list, the pages and the count, and keeps the hole between', async () => {
    back.db.daily = days('2026-10-12', '2026-11-20', (d) => d >= '2026-11-03' && d <= '2026-11-05')
    open('/m/archive/daily?line=1&from=2026-09-01&to=2026-12-15')
    const card = await summary()
    expect(card).toHaveTextContent('37 з 40')
    expect(card).toHaveTextContent('Пропущено 3')
    expect(textOf(card)).toContain('Записи з 12.10.2026 до 20.11.2026')
    // The period chosen is still the one on its button.
    expect(mainText()).toContain('01.09 – 15.12.2026')
    const pages = await walk(() => ({ rows: labels(), text: mainText() }))
    expect(pages).toHaveLength(2)
    expect(pages[0].rows[0]).toBe('20.11')
    expect(pages[1].rows.at(-1)).toBe('12.10')
    expect(pages.map((p) => p.text.match(/немає даних/g)?.length ?? 0)).toEqual([1, 0])
    expect(pages[0].text).toContain('03.11–05.11')
  })

  it('says when a line stopped in the running day, and nothing while it keeps up', async () => {
    back.db.hourly = hoursUpTo(1, '2026-12-16T09', 48, () => ({ volume: 1, pressure: 5 }))
    const first = open('/m/archive/hourly?line=1&period=day')
    expect(await summary()).toHaveTextContent('Останній запис: 16.12.2026 09:00')
    back.db.hourly = hoursUpTo(1, '2026-12-16T12', 48, () => ({ volume: 1, pressure: 5 }))
    await userEvent.click(screen.getByRole('button', { name: 'Оновити' }))
    await waitFor(() => expect(mainText()).not.toContain('Останній запис'))
    expect(where(first)).toBe('archive/hourly')
  })

  it('says when a closed period ends early, even if the whole server stopped there', async () => {
    back.db.lastPeriod = '2026-12-14T20:00:00'
    back.db.hourly = hoursUpTo(1, '2026-12-14T20', 72, () => ({ volume: 1, pressure: 5 }))
    open('/m/archive/hourly?line=1&from=2026-12-13&to=2026-12-15')
    expect(await summary()).toHaveTextContent('Останній запис: 14.12.2026 20:00')
    expect(mainText()).not.toContain('немає даних')
  })

  it('keeps the state of a period with no records at all', async () => {
    back.db.daily = []
    open(DAILY)
    expect(await screen.findByText('Немає даних за обраний період')).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Розмір сторінки' })).toBeNull()
  })
})

it('› goes to page 2 and older, ‹ back to page 1, in both copies of the pager', async () => {
  open(DAILY)
  await summary()
  const arrows = (i: number) =>
    within(screen.getAllByRole('navigation', { name: 'Розмір сторінки' })[i])
      .getAllByRole<HTMLButtonElement>('button')
      .slice(0, 2)
  for (const i of [0, 1]) {
    let [left, right] = arrows(i)
    expect([left.disabled, right.disabled]).toEqual([true, false])
    expect(right).toHaveAccessibleName('Наступна сторінка (старіші дані)')
    await userEvent.click(right)
    expect(pager()).toHaveTextContent('2 з 3')
    expect(labels()[0]).toBe('30.11')
    await userEvent.click(arrows(i)[1])
    ;[left, right] = arrows(i)
    expect([left.disabled, right.disabled]).toEqual([false, true])
    expect(left).toHaveAccessibleName('Попередня сторінка (новіші дані)')
    await userEvent.click(left)
    await userEvent.click(arrows(i)[0])
    expect(pager()).toHaveTextContent('1 з 3')
  }
})

describe('the list behind a counter', () => {
  // On the edges of the gas day 14.12 and of its 09:00 hour, and just outside.
  const ALARMS = [
    '2026-12-14T06:59:59',
    '2026-12-14T07:00:00',
    '2026-12-14T08:59:59',
    '2026-12-14T09:00:00',
    '2026-12-14T09:59:59',
    '2026-12-14T10:00:00',
    '2026-12-15T06:59:59',
    '2026-12-15T07:00:00',
  ]

  it('is as long as the counter of a day', async () => {
    back.db.alarms = ALARMS
    const r = open(DAILY)
    const row = await openRow(/^14\.12/)
    await userEvent.click(row.getByRole('button', { name: /^Аварії\s*6$/ }))
    await arrived(r, 'archive/sys')
    await screen.findByRole('list', { name: 'Аварії' })
    expect(entries('Аварії')).toHaveLength(6)
    expect(mainText()).toContain('6 записів')
    expect(entries('Аварії')[0]).toContain('15.12 06:59:59')
  })

  it('is as long as the counter of an hour', async () => {
    back.db.alarms = ALARMS
    open('/m/archive/hourly?line=1&from=2026-12-14&to=2026-12-14')
    const row = await openRow(/^09:00/)
    await userEvent.click(row.getByRole('button', { name: /^Аварії\s*2$/ }))
    await screen.findByRole('list', { name: 'Аварії' })
    expect(entries('Аварії')).toHaveLength(2)
  })

  it('is as long as the counter of the 25-hour day of the clock change', async () => {
    back.db.edits = [
      '2026-10-24T12:00:00',
      '2026-10-25T02:30:00',
      '2026-10-25T03:10:00',
      '2026-10-25T03:20:00',
      '2026-10-25T06:59:59',
      '2026-10-25T07:00:00',
    ]
    open('/m/archive/daily?line=1&from=2026-10-01&to=2026-10-31')
    const row = await openRow(/^24\.10/)
    await userEvent.click(row.getByRole('button', { name: /^Зміни\s*5$/ }))
    await screen.findByRole('list', { name: 'Зміни' })
    expect(entries('Зміни')).toHaveLength(5)
  })

  it('writes names and values as the desktop does', async () => {
    const long = 'Постановка на константу за каналом %s, виконана оператором з пульта обчислювача'
    back.db.edits = [
      { period: '2026-12-14T09:10:05', edit_name: long, old_value: 1, new_value: 1065353216 },
    ]
    open('/m/archive/edit?line=1&from=2026-12-14&to=2026-12-14')
    await screen.findByRole('list', { name: 'Зміни' })
    const [text] = entries('Зміни')
    expect(text).toContain('14.12 09:10:05')
    expect(text).toContain(long.replace('%s', 'T'))
    expect(text).toContain('Старе значення1')
    expect(text).toContain('Нове значення1.0000')
  })

  it('opens from an unknown counter, not from 0; lines without counters have none', async () => {
    back.db.failing.set('/sys_counts/', null)
    open(DAILY)
    const row = await openRow(/^14\.12/)
    expect(row.getByRole('button', { name: /^Аварії\s*—$/ })).toBeInTheDocument()
    expect(row.getByText('Зміни')).toBeInTheDocument()
    expect(row.queryByRole('button', { name: /^Зміни/ })).toBeNull()
  })

  it('asks nothing for a line that has no such archive', async () => {
    back.db.lines = []
    back.db.dpdLines = [{ id: 1, name: 'ДПД 1', lumg_id: 10, branch_id: 1 }]
    back.db.alarms = ALARMS
    open('/m/archive/sys?line=1&from=2026-12-14&to=2026-12-14')
    expect(await screen.findByText(/архів аварій та змін не ведеться/)).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it.each([
    ['an empty list', undefined, 'Аварій за цей час немає'],
    ['no connection', null, 'Немає звʼязку із сервером'],
    ['a server error', 500, 'Помилка завантаження даних'],
  ])('tells %s', async (_name, status, text) => {
    if (status !== undefined) back.db.failing.set('/sys/', status)
    open('/m/archive/sys?line=1&from=2026-12-14&to=2026-12-14')
    expect(await screen.findByText(text)).toBeInTheDocument()
    if (status === undefined) return
    back.db.failing.clear()
    await userEvent.click(screen.getByRole('button', { name: 'Повторити' }))
    expect(await screen.findByText('Аварій за цей час немає')).toBeInTheDocument()
  })
})

describe('the way back', () => {
  it('goes step by step from the alarms of an hour to the page the day was on', async () => {
    back.db.hourly = hoursUpTo(1, '2026-12-16T12', 24 * 40, () => ({ volume: 100, pressure: 5 }))
    back.db.alarms = ['2026-11-14T09:10:00']
    const r = open(DAILY)
    await summary()
    await userEvent.click(older())
    const main = screen.getByRole('main')
    main.scrollTop = 321
    main.dispatchEvent(new Event('scroll'))

    const day = await openRow(/^14\.11/)
    await userEvent.click(day.getByRole('button', { name: /^Об.єм/ }))
    await arrived(r, 'archive/hourly')
    expect(query(r)).toMatchObject({ from: '2026-11-14', to: '2026-11-14' })
    const hour = await openRow(/^09:00/)
    await userEvent.click(hour.getByRole('button', { name: /^Аварії\s*1$/ }))
    await arrived(r, 'archive/sys')
    expect(screen.getByRole('button', { name: 'Годинний' })).toHaveAttribute('aria-current', 'page')

    await userEvent.click(screen.getByRole('button', { name: 'Назад до 14.11.2026 09:00' }))
    await arrived(r, 'archive/hourly')
    expect(await sheet()).toHaveTextContent('14.11.2026 09:00')
    // Closing the sheet first leads on just the same.
    await userEvent.click(within(await sheet()).getAllByRole('button', { name: 'Закрити' })[0])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Назад до 14.11.2026' }))

    await arrived(r, 'archive/daily')
    expect(await sheet()).toHaveTextContent('14.11.2026')
    expect(query(r)).toMatchObject({ from: '2026-10-01', to: '2026-12-15' })
    expect(screen.getByRole('main', { hidden: true }).scrollTop).toBe(321)
    await act(() => r.navigate(-1))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(where(r)).toBe('archive/daily')
    expect(pager()).toHaveTextContent('2 з 3')
    expect(screen.queryByRole('button', { name: /^Назад/ })).toBeNull()
    // Nothing is left underneath.
    const { key } = r.state.location
    await act(() => r.navigate(-1))
    expect(r.state.location.key).toBe(key)
  })

  it('skips the sheets when a tab is tapped', async () => {
    back.db.alarms = ['2026-12-14T09:10:00']
    const r = open(DAILY)
    const day = await openRow(/^14\.12/)
    await userEvent.click(day.getByRole('button', { name: /^Об.єм/ }))
    await arrived(r, 'archive/hourly')
    const hour = await openRow(/^09:00/)
    await userEvent.click(hour.getByRole('button', { name: /^Аварії/ }))
    await arrived(r, 'archive/sys')
    await tab('Добовий')
    await arrived(r, 'archive/daily')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(query(r)).toMatchObject({ from: '2026-10-01', to: '2026-12-15' })
    expect(screen.queryByRole('button', { name: /^Назад/ })).toBeNull()
  })

  it('finds the gas days of hours folded as they were left', async () => {
    back.db.alarms = ['2026-12-14T09:10:00']
    // Monday to Wednesday: three gas days on one page of a week.
    const r = open('/m/archive/hourly?line=1&from=2026-12-14&to=2026-12-16')
    await summary()
    await userEvent.selectOptions(within(pager()).getByRole('combobox'), 'week')
    const fold = (day: RegExp) => screen.getByRole('button', { name: day })
    await userEvent.click(fold(/^16\.12(?! –)/))
    await userEvent.click(fold(/^14\.12(?! –)/))
    const hour = await openRow(/^09:00/)
    await userEvent.click(hour.getByRole('button', { name: /^Аварії\s*1$/ }))
    await arrived(r, 'archive/sys')
    await userEvent.click(screen.getByRole('button', { name: 'Назад до 14.12.2026 09:00' }))
    await arrived(r, 'archive/hourly')
    await sheet()
    await act(() => r.navigate(-1))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(fold(/^16\.12(?! –)/)).toHaveAttribute('aria-expanded', 'false')
    expect(fold(/^14\.12(?! –)/)).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('an address opened directly', () => {
  it.each([
    [
      'sys?line=1&from=2026-11-14&to=2026-11-14',
      'добового архіву',
      'archive/daily',
      '2026-11-01',
      '2026-11-30',
    ],
    [
      'edit?line=1&from=2026-12-15T05&to=2026-12-15T05',
      'годинного архіву',
      'archive/hourly',
      '2026-12-14',
      '2026-12-14',
    ],
  ])('%s has the matching archive behind it', async (path, name, under, from, to) => {
    const r = open(`/m/archive/${path}`)
    await userEvent.click(await screen.findByRole('button', { name: `Назад до ${name}` }))
    await arrived(r, under)
    expect(query(r)).toMatchObject({ line: '1', from, to })
    expect(screen.queryByRole('button', { name: /^Назад/ })).toBeNull()
  })

  it('that names no real time opens the archive of the line', async () => {
    const r = open('/m/archive/sys?line=1&from=2026-02-31&to=x')
    await arrived(r, 'archive/daily')
    expect(query(r).line).toBe('1')
  })
})
