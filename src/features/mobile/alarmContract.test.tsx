/** The alarm screens over answers recorded from the real server (`test/notifyAnswers.ts`). */
import { cleanup, configure, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/apiClient'
import { getTranslation } from '@/locales'
import { browserStubs, fakeBackend } from '@/test/fakeBackend'
import * as real from '@/test/notifyAnswers'
import { renderMobile } from '@/test/renderMobile'
import { resetMobileStore } from './mobileStore'

vi.mock('@/features/auth/UserContext', () => ({
  useUser: () => ({ user: { username: 'op', role: 'viewer' }, logout: vi.fn() }),
}))
vi.setConfig({ testTimeout: 30_000 })
configure({ asyncUtilTimeout: 5_000 })

let back: ReturnType<typeof fakeBackend>
beforeAll(browserStubs)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 26, 15, 40) })
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  resetMobileStore()
  back = fakeBackend()
  back.db.lastPeriod = '2026-12-26T12:00:00'
  back.db.lines = [{ id: 1, name: 'l1', lumg_id: 10, gas_volume_calc_id: 100 }] as never
  back.db.notify = {
    '/notify/settings': real.settingsNew,
    '/notify/summary': (p: Record<string, unknown>) =>
      p.scope === 'mine'
        ? real.summaryNoLines
        : p.period === '3d'
          ? real.summary3d
          : real.summaryLast,
    '/notify/cases': real.casesPressure,
  }
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})
const text = (el: Element) => (el.textContent ?? '').replace(/\s/g, ' ')
const button = (name: string | RegExp) => screen.findByRole('button', { name })
const cases = (alarm: number, line = 1) =>
  renderMobile(`/m/alarms/line?type=${alarm}&line=${line}&period=3d&scope=all`)

it('a new user has all default alarms, no lines, and no claim that there are no alarms', async () => {
  renderMobile('/m/alarms')
  await screen.findByText('Лінії ще не вибрано')
  expect(screen.getByRole('banner')).toHaveTextContent('Немає доступних даних')
  expect(screen.queryByText('Аварій немає')).toBeNull()
})

it('a line whose first alarm began before the window and which has one going on', async () => {
  renderMobile('/m/alarms?period=3d&scope=all&open=all')
  const rows = await screen.findAllByRole('button', { name: /^a10 · l1/ })
  // The type, 26 400 s in all, on the line that also has the 13:20 alarm.
  expect(rows.map(text).some((r) => /2.*7 год 20 хв.*раніше23\.12.*ще триває/.test(r))).toBe(true)
  // An event the device never closes.
  expect(rows.map(text).some((r) => /Завершено.*1—11:0026\.1211:0026\.12/.test(r))).toBe(true)
  expect(await button(/· l3/)).toHaveTextContent('дані лише до 10:00')
})

it('cases without a start, without an end and without a duration', async () => {
  back.db.notify['/notify/cases'] = real.casesSensor
  cases(3)
  expect(await button(/^08:00:00/)).toHaveTextContent('5 год 20 хв')
  expect(await button(/^раніше/)).toHaveTextContent('2 год')
  cleanup()
  back.db.notify['/notify/cases'] = real.casesInstant
  cases(4)
  expect(text(await button(/^11:00:00/))).toMatch(/^11:00:0026\.1211:00:0026\.12—$/)
})

it('no cases on a line without data, and a page beyond the last', async () => {
  back.db.notify['/notify/cases'] = real.casesNone
  cases(1, 4)
  await screen.findByText(getTranslation('uk', 'mNoAlarms'))
  cleanup()
  back.db.notify['/notify/cases'] = (p: Record<string, unknown>) =>
    p.skip ? real.casesBeyond : real.casesPressure
  cases(1)
  await button(/^13:20:00/)
})

it('refusals as the server words them', async () => {
  const { status, message } = real.refusals.cases404
  back.db.notify['/notify/cases'] = () => {
    throw new ApiError(message, status)
  }
  cases(1, 2)
  await screen.findByText('Лінія недоступна')
})

it('the archive of the whole list has the alarm of the hour not finished yet', async () => {
  const r = cases(1)
  // On the screen: going on since 13:20, while the hours end at 13:00.
  await button(/^13:20:00/)
  await waitFor(() => expect(r.trail()).toHaveLength(1))
  await userEvent.click(await button('Архів аварій лінії'))
  await waitFor(() => expect(r.router.state.location.pathname).toBe('/m/archive/sys'))
  const { from, to } = Object.fromEntries(new URLSearchParams(r.router.state.location.search))
  expect(from).toBe('2026-12-23T13')
  expect(to >= '2026-12-26T13', `the archive ends with the hour ${to}`).toBe(true)
})
