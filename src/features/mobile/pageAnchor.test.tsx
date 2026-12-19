/** The open page of a list while new data comes in. */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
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

const summary = () => screen.findByRole('button', { name: /Підсумок$/ })
const tab = (name: string) => userEvent.click(screen.getByRole('button', { name }))
const pager = () => screen.getAllByRole('navigation', { name: 'Розмір сторінки' })[0]
const older = () =>
  within(pager()).getByRole<HTMLButtonElement>('button', { name: /^Наступна сторінка/ })

const ONE = () => ({ volume: 1, pressure: 5 })
const refresh = () => userEvent.click(screen.getByRole('button', { name: 'Оновити' }))
/** The clock, the server and the line all reach `last` ('YYYY-MM-DDTHH'). */
function advance(last: string, count: number) {
  vi.setSystemTime(new Date(`${last}:30:00`))
  back.db.lastPeriod = `${last}:00:00`
  back.db.hourly = hoursUpTo(1, last, count, ONE)
}

it('the newest page follows the data into a new gas day', async () => {
  advance('2026-12-16T06', 24 * 7)
  open('/m/archive/hourly?line=1&from=2026-12-10&to=2026-12-16')
  await summary()
  expect(pager()).toHaveTextContent('15.12.2026')
  // Having looked at an older page and come back changes nothing.
  await userEvent.click(older())
  await userEvent.click(within(pager()).getByRole('button', { name: /^Попередня сторінка/ }))

  advance('2026-12-16T07', 24 * 7 + 1)
  await refresh()
  await waitFor(() => expect(pager()).toHaveTextContent('16.12.2026'))
  expect(pager()).toHaveTextContent('1 з 7')
})

it('another page size and back starts from the newest page', async () => {
  advance('2026-12-16T12', 24 * 7)
  open('/m/archive/hourly?line=1&from=2026-12-10&to=2026-12-16')
  await summary()
  await userEvent.click(older())
  const size = () => within(pager()).getByRole('combobox')
  await userEvent.selectOptions(size(), 'week')
  expect(pager()).toHaveTextContent('1 з 2')
  await userEvent.selectOptions(size(), 'day')
  expect(pager()).toHaveTextContent('1 з 7')
})

it('a page kept while away is on the same days, or the nearest left in a rolling period', async () => {
  const start = addDays('2026-12-16', -6)
  advance('2026-12-16T12', 24 * 9)
  open('/m/archive/hourly?line=1&period=days-7')
  await summary()
  expect(pager()).toHaveTextContent('1 з 7')
  for (let i = 0; i < 6; i++) await userEvent.click(older())
  expect(pager()).toHaveTextContent(`${start.slice(8)}.12.2026`)

  await tab('Огляд')
  advance('2026-12-17T12', 24 * 10)
  await tab('Годинний')
  await summary()
  // 10.12 has dropped out of the seven days: 11.12 is the nearest.
  await waitFor(() => expect(pager()).toHaveTextContent('11.12.2026'))
  expect(pager()).toHaveTextContent('7 з 7')
})
