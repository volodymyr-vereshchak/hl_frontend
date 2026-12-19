/**
 * The summary card in the morning, while yesterday's last records are still on
 * their way: a healthy line must not look broken. Today is 16.12.2026.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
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
import s from './mobile.module.css'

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

const days = (from: string, to: string, line = 1) => {
  const out = []
  for (let d = from; d <= to; d = addDays(d, 1))
    out.push({ line_id: line, period: d, volume: 100, pressure: 5 })
  return out
}

beforeAll(browserStubs)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 16, 13, 30) })
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  useMobileStore.setState(useMobileStore.getInitialState(), true)
  useSelectionStore.setState({ branchId: 1, lineId: 1, lineMeta: LINE, groupSel: null })
  back = fakeBackend()
  back.db.lines = [{ id: 1, lumg_id: 10, gas_volume_calc_id: 100, ...LINE } as never]
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function open(path: string, client = new QueryClient()) {
  client.setDefaultOptions({ queries: { retry: false, staleTime: 300_000 } })
  const router = createMemoryRouter([{ path: '/m/*', element: <MobileApp /> }], {
    initialEntries: [`/m/archive/${path}`],
  })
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

/** The card's lines about the records, with '!' before each in the warning colour. */
async function card() {
  const el = await screen.findByRole('button', { name: /Підсумок$/ })
  const lines = [...el.querySelectorAll(`.${s.heroFull}`)]
  const note = lines.at(-1)!.firstElementChild!
  return [...lines.slice(0, -1), note]
    .map((x) => (x.classList.contains(s.warn) ? '!' : '') + x.textContent!.replace(/\s/g, ' '))
    .filter(Boolean)
}
const clock = (h: number, m: number) => vi.setSystemTime(new Date(2026, 11, 16, h, m))
const hours = (last: string) => hoursUpTo(1, last, 72, () => ({ volume: 1, pressure: 5 }))

const MONTH = 'daily?line=1&period=month'
const WEEK = 'daily?line=1&period=last-7'
const PREVIOUS = 'hourly?line=1&period=last-day'

describe('the daily archive without the day that has just closed', () => {
  beforeEach(() => {
    back.db.lastPeriod = '2026-12-16T06:00:00'
    back.db.daily = days('2026-12-01', '2026-12-14')
  })

  it.each([MONTH, WEEK])('07:30, %s: says where it ends, with no warning', async (path) => {
    clock(7, 30)
    open(path)
    expect(await card()).toEqual(['Останній запис: 14.12.2026'])
  })

  it('09:30: warns, and calls a closed period incomplete', async () => {
    clock(9, 30)
    open(WEEK)
    expect(await card()).toEqual(['!Останній запис: 14.12.2026', '!Сума неповна'])
  })

  it('a line that stopped earlier is told at 07:30 already', async () => {
    back.db.daily = days('2026-12-01', '2026-12-13')
    clock(7, 30)
    open(WEEK)
    expect(await card()).toEqual(['!Останній запис: 13.12.2026', '!Сума неповна'])
  })

  it('07:30: warns at once when a line seen before has the day, and asks for nothing more', async () => {
    back.db.lines.push({
      id: 2,
      lumg_id: 10,
      gas_volume_calc_id: 100,
      ...LINE,
      name: 'Нитка 2',
    } as never)
    back.db.daily.push(...days('2026-12-01', '2026-12-15', 2))
    clock(7, 30)
    const client = new QueryClient()
    open('daily?line=2&period=month', client)
    expect(await card()).toEqual(['Без пропусків'])
    cleanup()
    open(MONTH, client)
    await waitFor(async () => expect(await card()).toEqual(['!Останній запис: 14.12.2026']))
    const asked = back.get.mock.calls
      .filter(([e]) => e === '/daily/')
      .map(([, p]) => (p as { line_id: number[] }).line_id)
    expect(asked).toEqual([[2], [1]])
  })
})

describe('the previous gas day by hours, without its last hour', () => {
  beforeEach(() => {
    back.db.lastPeriod = '2026-12-16T05:00:00'
    back.db.hourly = hours('2026-12-16T05')
  })

  it('07:30: says where it ends, with no warning', async () => {
    clock(7, 30)
    open(PREVIOUS)
    expect(await card()).toEqual(['Останній запис: 16.12.2026 05:00'])
  })

  it('09:30: warns and calls the sum incomplete', async () => {
    clock(9, 30)
    open(PREVIOUS)
    expect(await card()).toEqual(['!Останній запис: 16.12.2026 05:00', '!Сума неповна'])
  })

  it('07:30: warns at once when the server already has that hour', async () => {
    back.db.lastPeriod = '2026-12-16T06:00:00'
    clock(7, 30)
    open(PREVIOUS)
    await waitFor(async () =>
      expect(await card()).toEqual(['!Останній запис: 16.12.2026 05:00', '!Сума неповна']),
    )
  })

  it('a line that stopped in the evening is told at 07:30 already', async () => {
    back.db.hourly = hours('2026-12-15T20')
    clock(7, 30)
    open(PREVIOUS)
    expect(await card()).toEqual(['!Останній запис: 15.12.2026 20:00', '!Сума неповна'])
  })

  it('with every hour there is nothing to say', async () => {
    back.db.lastPeriod = '2026-12-16T06:00:00'
    back.db.hourly = hours('2026-12-16T06')
    clock(7, 30)
    open(PREVIOUS)
    expect(await card()).toEqual(['Без пропусків'])
  })
})
