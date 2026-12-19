/** The summary card when the records do not fill the chosen period. Today is 16.12.2026. */
import { render, screen } from '@testing-library/react'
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

const days = (from: string, to: string, hole?: string) => {
  const out = []
  for (let d = from; d <= to; d = addDays(d, 1))
    if (d !== hole) out.push({ line_id: 1, period: d, volume: 100, pressure: 5 })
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
  back.db.lastPeriod = '2026-12-16T12:00:00'
  back.db.lines = [{ id: 1, lumg_id: 10, gas_volume_calc_id: 100, ...LINE } as never]
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** The two texts of the card and how each looks. */
async function card(path: string) {
  const router = createMemoryRouter([{ path: '/m/*', element: <MobileApp /> }], {
    initialEntries: [`/m/archive/${path}`],
  })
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
  const el = await screen.findByRole('button', { name: /Підсумок$/ })
  const look = (x: Element | null | undefined) =>
    x && {
      text: (x.textContent ?? '').replace(/\s/g, ' '),
      warn: x.classList.contains(s.warn),
      icon: !!x.querySelector('svg'),
    }
  const full = [...el.querySelectorAll(`.${s.heroFull}`)]
  const reach = full.length > 1 ? look(full[0]) : null
  return { reach, note: look(full.at(-1)!.firstElementChild), text: el.textContent ?? '' }
}

const NOVEMBER = 'daily?line=1&from=2026-11-01&to=2026-11-30'

it('closed month, stopped on the 5th: warns and calls the sum incomplete', async () => {
  back.db.daily = days('2026-11-01', '2026-11-05')
  const { reach, note, text } = await card(NOVEMBER)
  expect(text).toContain('5 з 5')
  expect(reach).toEqual({ text: 'Останній запис: 05.11.2026', warn: true, icon: true })
  expect(note).toMatchObject({ text: 'Сума неповна', warn: true })
  expect(text).not.toContain('Без пропусків')
})

it('closed month, started late: the same note, in quiet colour', async () => {
  back.db.daily = days('2026-11-20', '2026-11-30')
  const { reach, note } = await card(NOVEMBER)
  expect(reach).toEqual({ text: 'Перший запис: 20.11.2026', warn: false, icon: false })
  expect(note).toEqual({ text: 'Сума неповна', warn: false, icon: false })
})

it('closed month, late and stopped, with a hole: says all of it once', async () => {
  back.db.daily = days('2026-11-10', '2026-11-20', '2026-11-12')
  const { reach, note } = await card(NOVEMBER)
  expect(reach).toEqual({ text: 'Записи з 10.11.2026 до 20.11.2026', warn: true, icon: true })
  expect(note).toEqual({ text: 'Пропущено 1 добу — сума неповна', warn: true, icon: true })
})

it('closed month with every record: «Без пропусків», quietly', async () => {
  back.db.daily = days('2026-11-01', '2026-11-30')
  const { reach, note } = await card(NOVEMBER)
  expect(reach).toBeNull()
  expect(note).toEqual({ text: 'Без пропусків', warn: false, icon: false })
})

it('running month, stopped: warns, with neither of the two notes', async () => {
  back.db.daily = days('2026-12-01', '2026-12-05')
  const { reach, note } = await card('daily?line=1&period=month')
  expect(reach).toEqual({ text: 'Останній запис: 05.12.2026', warn: true, icon: true })
  expect(note).toEqual({ text: '', warn: false, icon: false })
})

it('running month up to yesterday is full', async () => {
  back.db.daily = days('2026-12-01', '2026-12-15')
  expect((await card('daily?line=1&period=month')).note!.text).toBe('Без пропусків')
})

it('closed gas day, stopped at 20:00: warns and calls the sum incomplete', async () => {
  back.db.hourly = hoursUpTo(1, '2026-12-14T20', 72, () => ({ volume: 1, pressure: 5 }))
  const { reach, note } = await card('hourly?line=1&from=2026-12-14&to=2026-12-14')
  expect(reach).toEqual({ text: 'Останній запис: 14.12.2026 20:00', warn: true, icon: true })
  expect(note).toMatchObject({ text: 'Сума неповна', warn: true })
})

it('running gas day, stopped: warns, and the day still only runs', async () => {
  back.db.hourly = hoursUpTo(1, '2026-12-16T09', 48, () => ({ volume: 1, pressure: 5 }))
  const { reach, note } = await card('hourly?line=1&period=day')
  expect(reach).toEqual({ text: 'Останній запис: 16.12.2026 09:00', warn: true, icon: true })
  expect(note).toEqual({ text: 'Доба триває', warn: false, icon: false })
})
