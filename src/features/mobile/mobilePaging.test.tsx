/**
 * Pages of the phone archives on the screen, and the shared period on the way
 * between the archives. In-memory backend, real router and history.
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
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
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
const query = (r: ReturnType<typeof open>) =>
  Object.fromEntries(new URLSearchParams(r.state.location.search))
const pager = () => screen.getAllByRole('navigation', { name: 'Розмір сторінки' })[0]
const older = () => within(pager()).getByRole<HTMLButtonElement>('button', { name: /^Наступна сторінка/ })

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

describe('all pages together', () => {
  it.each([
    ['month', 5],
    ['quarter', 2],
    ['year', 2],
  ])('hold every day of the period once, newest first, by %s', async (unit, count) => {
    back.db.daily = days('2025-10-20', '2026-02-10')
    open('/m/archive/daily?line=1&from=2025-10-20&to=2026-02-10')
    await summary()
    await userEvent.selectOptions(within(pager()).getByRole('combobox'), unit)
    const pages = await walk(labels)
    expect(pages).toHaveLength(count)
    const expected = back.db.daily
      .map((r) => `${r.period.slice(8)}.${r.period.slice(5, 7)}.${r.period.slice(2, 4)}`)
      .reverse()
    expect(pages.flat()).toEqual(expected)
  })

  it('hold every hour around the autumn clock change once, all 25 on one page', async () => {
    vi.setSystemTime(new Date(2026, 9, 28, 13, 30))
    back.db.lastPeriod = '2026-10-28T12:00:00'
    back.db.hourly = hoursUpTo(1, '2026-10-26T06', 72, () => ({ volume: 1, pressure: 5 }))
    const twice = back.db.hourly.findIndex((r) => r.period === '2026-10-25T03:00:00')
    back.db.hourly.splice(twice, 0, { ...back.db.hourly[twice] })
    open('/m/archive/hourly?line=1&from=2026-10-23&to=2026-10-25')
    await summary()
    const pages = await walk(labels)
    expect(pages.map((x) => x.length)).toEqual([24, 25, 24])
    for (const page of pages) {
      expect(page[0]).toBe('06:00')
      expect(page.at(-1)).toBe('07:00')
    }
    expect(pages[1].filter((x) => x === '03:00')).toHaveLength(2)
  })

  it('hold the 23 hours of the spring gas day with no hole', async () => {
    vi.setSystemTime(new Date(2026, 3, 2, 13, 30))
    back.db.lastPeriod = '2026-04-02T12:00:00'
    back.db.hourly = hoursUpTo(1, '2026-03-30T06', 72, () => ({ volume: 1, pressure: 5 })).filter(
      (r) => r.period !== '2026-03-29T03:00:00',
    )
    open('/m/archive/hourly?line=1&from=2026-03-27&to=2026-03-29')
    expect(await summary()).toHaveTextContent('71 з 71')
    expect((await walk(labels)).map((x) => x.length)).toEqual([24, 23, 24])
  })
})

describe('a run of missing days', () => {
  it('over a page boundary is said on both pages and hides no row', async () => {
    back.db.daily = days('2026-10-01', '2026-12-15', (d) => d >= '2026-11-28' && d <= '2026-12-03')
    open('/m/archive/daily?line=1&from=2026-11-01&to=2026-12-15')
    expect(await summary()).toHaveTextContent('39 з 45')
    const pages = await walk(() => ({ rows: labels(), text: mainText() }))
    expect(pages.map((x) => x.rows.length)).toEqual([12, 27])
    for (const page of pages) expect(page.text).toContain('28.11–03.12')
    expect(pages[0].rows.at(-1)).toBe('04.12')
    expect(pages[1].rows[0]).toBe('27.11')
  })

  it('that fills a page is still said on it', async () => {
    back.db.daily = days('2026-10-01', '2026-12-15', (d) => d.startsWith('2026-11'))
    open('/m/archive/daily?line=1&from=2026-10-01&to=2026-12-15')
    await summary()
    const pages = await walk(() => ({ rows: labels(), text: mainText() }))
    expect(pages[1].rows).toEqual([])
    expect(pages[1].text).toContain('01.11–30.11')
  })
})

describe('the open page', () => {
  it('stays on the same days when a refresh brings the first hour of a new gas day', async () => {
    vi.setSystemTime(new Date(2026, 11, 16, 8, 10))
    back.db.lastPeriod = '2026-12-16T06:00:00'
    back.db.hourly = hoursUpTo(1, '2026-12-16T06', 24 * 7, () => ({ volume: 1, pressure: 5 }))
    open('/m/archive/hourly?line=1&from=2026-12-10&to=2026-12-16')
    await summary()
    await userEvent.click(older())
    expect(pager()).toHaveTextContent('14.12.2026')
    expect(pager()).toHaveTextContent('2 з 6')

    back.db.lastPeriod = '2026-12-16T07:00:00'
    back.db.hourly = hoursUpTo(1, '2026-12-16T07', 24 * 7 + 1, () => ({ volume: 1, pressure: 5 }))
    await userEvent.click(screen.getByRole('button', { name: 'Оновити' }))
    await waitFor(() => expect(pager()).toHaveTextContent('з 7'))
    expect(pager()).toHaveTextContent('14.12.2026')
  })

  it('disappears with the pager when the new size holds the whole period', async () => {
    open('/m/archive/daily?line=1&from=2026-10-01&to=2026-12-15')
    await summary()
    await userEvent.click(older())
    expect(pager()).toHaveTextContent('2 з 3')
    await userEvent.selectOptions(within(pager()).getByRole('combobox'), 'year')
    await waitFor(() => expect(labels()).toHaveLength(76))
  })
})

describe('the shared period', () => {
  it('survives a long period, «Години за…» and Back, the page included', async () => {
    const r = open('/m/archive/daily?line=1&from=2026-10-05&to=2026-12-15')
    await summary()
    await userEvent.click(older())
    await userEvent.click(screen.getByRole('button', { name: /^14\.11/ }))
    await userEvent.click(await screen.findByRole('button', { name: /Години за 14\.11/ }))
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/archive/hourly'))
    await userEvent.click(screen.getByRole('button', { name: 'Назад до 14.11.2026' }))
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/archive/daily'))
    await summary()
    expect(query(r)).toMatchObject({ from: '2026-10-05', to: '2026-12-15' })
    expect(pager()).toHaveTextContent('2 з 3')
    // And the daily period is again the one to hand over.
    await tab('Годинний')
    await waitFor(() => expect(query(r)).toMatchObject({ from: '2026-10-05', to: '2026-12-15' }))
  })

  it('goes through «Огляд» both ways', async () => {
    const r = open('/m/archive/daily?line=1&from=2026-11-03&to=2026-12-05')
    await summary()
    await tab('Огляд')
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/overview'))
    await tab('Годинний')
    await waitFor(() => expect(query(r)).toMatchObject({ from: '2026-11-03', to: '2026-12-05' }))
    await act(() => r.navigate('/m/archive/hourly?line=1&from=2026-12-09&to=2026-12-11'))
    await summary()
    await tab('Огляд')
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/overview'))
    await tab('Добовий')
    await waitFor(() => expect(query(r)).toMatchObject({ from: '2026-12-09', to: '2026-12-11' }))
  })

  it('takes several gas days picked after «Години за…» to the daily tab', async () => {
    const r = open('/m/archive/daily?line=1&from=2026-12-01&to=2026-12-15')
    await summary()
    await userEvent.click(screen.getByRole('button', { name: /^14\.12/ }))
    await userEvent.click(await screen.findByRole('button', { name: /Години за 14\.12/ }))
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/archive/hourly'))
    await summary()
    await userEvent.click(within(screen.getByRole('main')).getAllByRole('button')[1])
    const sheet = await screen.findByRole('dialog')
    await userEvent.click(within(sheet).getByRole('button', { name: /7 діб/ }))
    await waitFor(() => expect(query(r).period).toBe('days-7'))

    await tab('Добовий')
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/archive/daily'))
    await waitFor(() => expect(query(r).period).toBe('days-7'))
  })

  it('is a preset counted from the gas day it is opened on', async () => {
    const r = open('/m/archive/daily?line=1&period=last-7')
    await summary()
    expect(mainText()).toContain('09.12 – 15.12.2026')
    vi.setSystemTime(new Date(2026, 11, 17, 7, 0))
    await tab('Годинний')
    await waitFor(() => expect(query(r).period).toBe('last-7'))
    await waitFor(() => expect(mainText()).toContain('10.12 – 16.12.2026'))
  })

  it.each([
    ['reversed', 'from=2026-12-14&to=2026-12-12', '12.12 – 14.12.2026', { from: '2026-12-12' }],
    ['impossible', 'from=2026-02-30&to=2026-12-12', '16.12.2026', { period: 'month' }],
    ['half given', 'from=2026-12-12', '16.12.2026', { period: 'month' }],
    ['past today', 'from=2026-12-12&to=2030-01-01', '12.12 – 16.12.2026', { to: '2026-12-16' }],
  ])('%s in the address is put right, and then carried', async (_name, qs, shown, carried) => {
    const r = open(`/m/archive/hourly?line=1&${qs}`)
    await summary()
    expect(mainText()).toContain(shown)
    await tab('Добовий')
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/archive/daily'))
    expect(query(r)).toMatchObject(carried)
  })
})

describe('the full-screen chart in the history', () => {
  const dialog = () => screen.queryByRole('dialog', { name: 'Нитка 1' })
  const expand = () => screen.findByRole('button', { name: /Розгорнути/ }, { timeout: 8000 })
  let element: Element | null = null
  const html = document.documentElement
  const fullscreen = (request: unknown) => {
    element = null
    Object.defineProperty(document, 'fullscreenEnabled', { value: true, configurable: true })
    Object.defineProperty(document, 'fullscreenElement', { get: () => element, configurable: true })
    document.exitFullscreen = async () => browserLeaves()
    html.requestFullscreen = request as never
  }
  const browserLeaves = () => {
    element = null
    document.dispatchEvent(new Event('fullscreenchange'))
  }
  const enters = async () => {
    element = html
    document.dispatchEvent(new Event('fullscreenchange'))
  }
  /** The archive opened over the overview, so that one Back too many shows. */
  const openOverOverview = async () => {
    localStorage.setItem('hlv-m-archive-view-daily', '"chart"')
    const r = open('/m/overview')
    await act(() => r.navigate('/m/archive/daily?line=1&from=2026-12-01&to=2026-12-15'))
    await expand()
    return r
  }
  const backIsOverview = async (r: ReturnType<typeof open>) => {
    expect(r.state.location.pathname).toBe('/m/archive/daily')
    expect(r.state.location.state?.sheet).toBeUndefined()
    await act(() => r.navigate(-1))
    await waitFor(() => expect(r.state.location.pathname).toBe('/m/overview'))
  }

  it('leaves one step to the screen before, after ✕', async () => {
    fullscreen(enters)
    const r = await openOverOverview()
    await userEvent.click(await expand())
    await waitFor(() => expect(dialog()).not.toBeNull())
    await userEvent.click(within(dialog()!).getByRole('button', { name: 'Закрити' }))
    await waitFor(() => expect(dialog()).toBeNull())
    expect(element).toBeNull()
    await backIsOverview(r)
  })

  it('closes with the browser’s own way out of full screen, in one step', async () => {
    fullscreen(enters)
    const r = await openOverOverview()
    await userEvent.click(await expand())
    await waitFor(() => expect(dialog()).not.toBeNull())
    await act(async () => browserLeaves())
    await waitFor(() => expect(dialog()).toBeNull())
    await backIsOverview(r)
  })

  it('opens as a layer when the browser refuses full screen', async () => {
    fullscreen(() => Promise.reject(new TypeError('refused')))
    const r = await openOverOverview()
    await userEvent.click(await expand())
    await waitFor(() => expect(dialog()).not.toBeNull())
    await act(() => r.navigate(-1))
    await waitFor(() => expect(dialog()).toBeNull())
    await backIsOverview(r)
  })
})
