/** The alarm screens: summary, cases, settings, choice of lines and first enabling. */
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AlarmCases, AlarmLineRow, AlarmSummary, NotifySettings } from '@/api/notify'
import { ANDROID_STATE_EVENT } from '@/lib/androidApp'
import { api, ApiError } from '@/lib/apiClient'
import { LanguageProvider } from '@/locales/LanguageContext'
import { useSelectionStore } from '@/store/selectionStore'
import { browserStubs, fakeBackend } from '@/test/fakeBackend'
import { MobileApp } from './MobileApp'
import { MobileLoginPage } from './MobileLoginPage'
import { resetMobileStore } from './mobileStore'

vi.mock('@/features/auth/UserContext', () => ({
  useUser: () => ({ user: { username: 'op', role: 'viewer' }, logout: vi.fn(), login: vi.fn() }),
}))
vi.setConfig({ testTimeout: 30_000 })
// A busy machine takes over the default second for a screen to appear.
configure({ asyncUtilTimeout: 5_000 })

/** A save is never repeated by itself, and ends with the session. */
const ONCE = { once: true, signal: expect.any(AbortSignal) }

const names = (id: number) => ({
  line_id: id,
  line_name: `Нитка ${id}`,
  calc_name: 'Обчислювач 1',
  lumg_id: 10,
  lumg_name: 'ЛУМГ 1',
  branch_id: 1,
  branch_name: 'Філія А',
})
const row = (id: number, p: Partial<AlarmLineRow> = {}): AlarmLineRow => ({
  ...names(id),
  count: 1,
  total_s: 1175,
  ongoing: false,
  first_start: '2026-12-25T13:12:05',
  before_window: false,
  last_end: '2026-12-25T13:31:40',
  data_until: '2026-12-25T14:00:00',
  ...p,
})
const LIVE = row(1, {
  count: 2,
  total_s: 15_180,
  ongoing: true,
  last_end: null,
  data_until: '2026-12-25T11:00:00',
})
const EARLIER = row(2, { first_start: null, before_window: true, total_s: null })

function summaryOf(p: Record<string, unknown>): AlarmSummary {
  const { period, scope } = p as Pick<AlarmSummary, 'period' | 'scope'>
  const from = { last: '2026-12-25T13:00:00', '24h': '2026-12-24T14:00:00', '3d': '2026-12-22T14:00:00' }
  return {
    period,
    scope,
    as_of: '2026-12-25T14:00:00',
    window_from: '2026-12-22T14:00:00',
    period_from: from[period],
    period_to: '2026-12-25T14:00:00',
    update: {
      at: '2026-12-25T14:18:00',
      hours_from: '2026-12-25T13:00:00',
      hours_to: '2026-12-25T14:00:00',
    },
    lines_total: 3,
    lines_with_alarms: 2,
    lines_ongoing: 1,
    alarms: [
      { id: 5, name_uk: 'Перепад', name_ru: 'Перепад', count: 2, total_s: 15_180, ongoing: true, lines: [LIVE] },
      { id: 6, name_uk: 'Відмова', name_ru: 'Отказ', count: 1, total_s: null, ongoing: false, lines: [EARLIER] },
    ],
  }
}
const casesOf = (p: Record<string, unknown>): AlarmCases => {
  const { alarms, lines_total, lines_with_alarms, lines_ongoing, ...span } = summaryOf(p)
  void [alarms, lines_total, lines_with_alarms, lines_ongoing]
  const base = { code: 175, before_window: false, ongoing: false }
  const items = [
    { ...base, key: 'a', name: 'Тиск менше Pmin', start: '2026-12-24T09:46:12', end: null, ongoing: true, duration_s: 90_000 },
    { ...base, key: 'b', name: 'Тиск більше Pmax', start: '2026-12-25T13:12:05', end: '2026-12-25T13:31:40', duration_s: 1175 },
    { ...base, key: 'c', name: 'Тиск більше Pmax', start: null, before_window: true, end: '2026-12-22T19:30:08', duration_s: 19_808 },
  ]
  return {
    ...span,
    alarm: { id: 5, name_uk: 'Перепад', name_ru: 'Перепад' },
    line: names(1),
    data_until: '2026-12-25T11:00:00',
    count: 3,
    total_s: 110_983,
    ongoing: true,
    longest_s: 90_000,
    event_names: ['Тиск більше Pmax', 'Тиск менше Pmin'],
    total: 3,
    items,
  }
}
const alarm = (id: number, name: string) => ({
  id,
  name_uk: name,
  name_ru: name,
  description_uk: null,
  description_ru: null,
  default_on: true,
})

let back: ReturnType<typeof fakeBackend>
let client: QueryClient
let settings: NotifySettings
let put: ReturnType<typeof vi.spyOn>
let app: Record<string, ReturnType<typeof vi.fn>>
let phone: Record<string, unknown>

beforeAll(browserStubs)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 25, 14, 30) })
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  resetMobileStore()
  useSelectionStore.setState({ branchId: 1, lineId: null, lineMeta: null, groupSel: null })
  back = fakeBackend()
  back.db.lastPeriod = '2026-12-25T13:00:00'
  back.db.lumgs = [
    { id: 10, name: 'ЛУМГ 1', branch_id: 1 },
    { id: 11, name: 'ЛУМГ 2', branch_id: 1 },
  ]
  back.db.calcs = [
    { id: 100, name: 'Обчислювач 1', lumg_id: 10 },
    { id: 110, name: 'Обчислювач 2', lumg_id: 11 },
  ]
  back.db.lines = [
    { id: 1, name: 'Нитка 1', lumg_id: 10, gas_volume_calc_id: 100 },
    { id: 2, name: 'Нитка 2', lumg_id: 10, gas_volume_calc_id: 100 },
    { id: 3, name: 'Нитка 3', lumg_id: 11, gas_volume_calc_id: 110 },
  ] as never
  back.db.virtual = [{ id: 77, name: 'Кільце', lumg_id: 10 }]
  settings = {
    alarms_configured: true,
    scope_configured: true,
    alarm_ids: [5, 6],
    scope: { branch_ids: [1], lumg_ids: [], line_ids: [] },
    lines_total: 3,
    alarms: [alarm(5, 'Перепад'), alarm(6, 'Відмова')],
  }
  back.db.notify = {
    '/notify/settings': () => settings,
    '/notify/summary': summaryOf,
    '/notify/cases': casesOf,
  }
  put = vi.spyOn(api, 'put').mockImplementation(async (_url, data) => {
    settings = { ...settings, ...(data as object) }
    return structuredClone(settings) as never
  })
  phone = {
    appVersion: '1.0',
    enabled: false,
    notifications: 'granted',
    background: 'allowed',
    lastCheck: '2026-12-25T14:21:00',
    lastCheckResult: 'ok',
    serverUrl: 'http://192.0.2.10:3001',
    autostartHint: false,
  }
})
afterEach(() => {
  cleanup()
  delete window.HLViewerApp
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function installApp(state: Record<string, unknown> = {}) {
  Object.assign(phone, state)
  app = {
    getState: vi.fn(() => JSON.stringify(phone)),
    setEnabled: vi.fn((on: boolean) => void (phone.enabled = on)),
    requestNotifications: vi.fn(),
    requestBackground: vi.fn(),
    openNotificationSettings: vi.fn(),
    openServerSettings: vi.fn(),
    openUnusedAppSettings: vi.fn(),
    alarmsSeen: vi.fn(),
  }
  window.HLViewerApp = app
}
function phoneReports(state: Record<string, unknown>) {
  Object.assign(phone, state)
  act(() => void window.dispatchEvent(new Event(ANDROID_STATE_EVENT)))
}

function open(path: string, keep = false) {
  if (!keep) client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createMemoryRouter(
    [
      { path: '/m/*', element: <MobileApp /> },
      { path: '*', element: <div>desktop</div> },
    ],
    { initialEntries: [path] },
  )
  const view = render(
    <MantineProvider env="test">
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <RouterProvider router={router} />
        </LanguageProvider>
      </QueryClientProvider>
    </MantineProvider>,
  )
  return Object.assign(router, { unmount: view.unmount })
}
type Router = ReturnType<typeof open>
const where = (r: Router) => r.state.location.pathname + r.state.location.search
const arrived = (r: Router, path: string) => waitFor(() => expect(where(r)).toBe(path))
const mainText = () => screen.getByRole('main').textContent!.replace(/\s/g, ' ')
const click = async (role: string, name: string | RegExp) =>
  userEvent.click(await screen.findByRole(role, { name }))
const back1 = (r: Router) => act(() => r.navigate(-1))
/** A screen opened by its address, once the one underneath is in place. */
async function settle(path: string, keep = false) {
  const r = open(path, keep)
  await waitFor(() => expect(r.state.location.state?.trail).toHaveLength(1))
  return r
}
const NO_ALARMS = (p: Record<string, unknown>) => ({
  ...summaryOf(p),
  alarms: [],
  lines_with_alarms: 0,
  lines_ongoing: 0,
})

describe('the summary', () => {
  it('shows lines, states, times and the hour the data end with', async () => {
    await settle('/m/alarms')
    const line = await screen.findByRole('button', { name: /^Обчислювач 1 · Нитка 1/ })
    expect(line).toHaveTextContent('дані лише до 11:00')
    expect(line).toHaveTextContent('4 год 13 хв')
    expect(line).toHaveTextContent('ще триває')
    expect(line).not.toHaveTextContent('Філія А')
    const other = screen.getByRole('button', { name: /^Обчислювач 1 · Нитка 2/ })
    expect(other).toHaveTextContent('раніше22.12')
    expect(other).not.toHaveTextContent('дані лише')
    expect(screen.getByRole('banner')).toHaveTextContent('Дані станом на 25.12.2026 13:00–14:00')
    expect(mainText()).toContain('Записи за 13:00–14:00, отримані о 14:18, і все, що триває')
    expect(screen.getByRole('navigation').querySelector('[aria-current]')).toBeNull()
  })

  it('opens finished types by itself only in the update, and all from a notification', async () => {
    const r = await settle('/m/alarms?period=24h&scope=all')
    const live = await screen.findByRole('button', { name: /^Обчислювач 1 · Нитка 1/ })
    expect(live).toHaveTextContent('Філія А · ЛУМГ 1')
    expect(screen.queryByRole('button', { name: /^Обчислювач 1 · Нитка 2/ })).toBeNull()
    await click('button', 'Оновлення')
    await screen.findByRole('button', { name: /^Обчислювач 1 · Нитка 2/ })
    expect(where(r)).toBe('/m/alarms?period=last&scope=all')
    cleanup()
    await settle('/m/alarms?period=3d&scope=mine&open=all')
    await screen.findByRole('button', { name: /^Обчислювач 1 · Нитка 2/ })
  })

  it('has the overview underneath when opened by a notification', async () => {
    const r = await settle('/m/alarms?period=24h&scope=mine&open=all')
    expect(where(r)).toBe('/m/alarms?period=24h&scope=mine&open=all')
    await back1(r)
    await arrived(r, '/m/overview')
  })

  it('opens from the menu on top of the screen the menu was opened on', async () => {
    const r = open('/m/overview')
    await click('button', 'Меню')
    await screen.findByText('Ваші лінії: з аваріями 2, тривають 1')
    await screen.findByText('3 лінії · 2 види аварій')
    await click('button', /^Аварії/)
    await arrived(r, '/m/alarms')
    // From the menu again: neither a second copy nor a step away.
    await click('button', 'Меню')
    await click('button', /^Аварії/)
    await waitFor(() => expect(r.state.location.state.sheet).toBeUndefined())
    await click('button', 'Налаштувати')
    await arrived(r, '/m/alarms/settings')
    await click('button', 'Меню')
    await click('button', /^Аварії/)
    await arrived(r, '/m/alarms')
    await back1(r)
    await arrived(r, '/m/overview')
  })

  it('finds its groups as they were left when Back returns from the cases', async () => {
    const r = await settle('/m/alarms?period=24h&scope=mine')
    await click('button', /^Відмова/)
    await click('button', /^Обчислювач 1 · Нитка 2/)
    await arrived(r, '/m/alarms/line?type=6&line=2&period=24h&scope=mine')
    await back1(r)
    await screen.findByRole('button', { name: /^Обчислювач 1 · Нитка 2/ })
  })

  it('says there are none only about lines and types that are followed', async () => {
    back.db.notify['/notify/summary'] = NO_ALARMS
    const r = await settle('/m/alarms')
    await screen.findByText('Аварій немає')
    expect(mainText()).toContain('На ваших 3 лініях немає ні нових, ні незавершених аварій.')
    await click('button', 'Показати за 24 години')
    await arrived(r, '/m/alarms?period=24h&scope=mine')
    cleanup()
    settings.alarm_ids = []
    await settle('/m/alarms')
    await screen.findByText('Види аварій не вибрано')
    expect(screen.queryByText('Аварій немає')).toBeNull()
  })

  it('offers a choice when no line is followed', async () => {
    back.db.notify['/notify/summary'] = (p: Record<string, unknown>) =>
      p.scope === 'all'
        ? summaryOf(p)
        : { ...NO_ALARMS(p), as_of: null, period_from: null, period_to: null, update: null, lines_total: 0 }
    const r = await settle('/m/alarms')
    await screen.findByText('Лінії ще не вибрано')
    expect(screen.queryByText('Аварій немає')).toBeNull()
    await click('button', 'Показати всі аварії')
    await arrived(r, '/m/alarms?period=last&scope=all')
    await screen.findByRole('button', { name: /^Обчислювач 1 · Нитка 1/ })
  })

  it('never says there are none when the server did not answer', async () => {
    back.db.failing.set('/notify/summary', null)
    await settle('/m/alarms')
    await screen.findByText('Немає звʼязку із сервером')
    expect(screen.queryByText('Аварій немає')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Оновлення' })).toBeNull()
    cleanup()
    back.db.failing.set('/notify/summary', 500)
    await settle('/m/alarms')
    await screen.findByText('Сервер відповів помилкою (500).')
    expect(screen.getByRole('button', { name: 'Оновлення' })).toBeInTheDocument()
  })
})

describe('alarms are reported as seen', () => {
  const PATH = '/m/alarms?period=24h&scope=mine&open=all'
  const unseen = { period: '24h', token: '3' }

  it('once the user has their own from the server', async () => {
    installApp({ unseen })
    await settle(PATH)
    await screen.findByRole('button', { name: /^Обчислювач 1 · Нитка 2/ })
    await waitFor(() => expect(app.alarmsSeen).toHaveBeenCalledWith('3'))
  })

  it('not for all alarms, not for the menu, not for a failure', async () => {
    installApp({ unseen })
    await settle('/m/alarms?scope=all')
    await screen.findByRole('button', { name: /^Обчислювач 1 · Нитка 1/ })
    await click('button', 'Меню')
    await screen.findByText('Ваші лінії: з аваріями 2, тривають 1')
    cleanup()
    back.db.failing.set('/notify/summary', null)
    await settle(PATH)
    await screen.findByText('Немає звʼязку із сервером')
    expect(app.alarmsSeen).not.toHaveBeenCalled()
  })

  it('not for a cached answer whose refresh failed, but for the one that then succeeds', async () => {
    installApp({ unseen })
    const r = await settle(PATH)
    await waitFor(() => expect(app.alarmsSeen).toHaveBeenCalledWith('3'))
    r.unmount()
    app.alarmsSeen.mockClear()
    back.db.failing.set('/notify/summary', null)
    await settle(PATH, true)
    await screen.findByText(/^Показано дані, отримані о/)
    expect(screen.getByRole('button', { name: /^Обчислювач 1 · Нитка 1/ })).toBeInTheDocument()
    expect(app.alarmsSeen).not.toHaveBeenCalled()
    back.db.failing.clear()
    vi.setSystemTime(new Date(2026, 11, 25, 14, 31))
    await click('button', 'Повторити')
    await waitFor(() => expect(app.alarmsSeen).toHaveBeenCalledWith('3'))
  })
})

describe('the cases of a line', () => {
  const PATH = '/m/alarms/line?type=5&line=1&period=24h&scope=mine'

  it('open the archive of alarms over their hours, and Back returns', async () => {
    const r = await settle(PATH)
    const finished = await screen.findByRole('button', { name: /^13:12:05/ })
    expect(finished).toHaveTextContent('Тиск більше Pmax')
    expect(screen.getByRole('banner')).toHaveTextContent('25.12.2026 10:00–11:00')
    await userEvent.click(finished)
    await arrived(r, '/m/archive/sys?line=1&from=2026-12-25T13&to=2026-12-25T13')
    await click('button', 'Назад до аварій лінії')
    await arrived(r, PATH)
    // To the last hour of the line's own data, which end at 11:00.
    await click('button', /^09:46:12/)
    await arrived(r, '/m/archive/sys?line=1&from=2026-12-24T09&to=2026-12-25T10')
    await back1(r)
    await click('button', /^раніше/)
    await arrived(r, '/m/archive/sys?line=1&from=2026-12-22T14&to=2026-12-22T19')
    await back1(r)
    await back1(r)
    await arrived(r, '/m/alarms?period=24h&scope=mine')
  })

  it('lead to the archive of the whole list', async () => {
    const r = await settle(PATH)
    await click('button', 'Архів аварій лінії')
    await arrived(r, '/m/archive/sys?line=1&from=2026-12-22T14&to=2026-12-25T13')
  })

  it('come in pages', async () => {
    const many = (p: Record<string, unknown>) => {
      const all = casesOf(p)
      const items = Array.from({ length: 120 }, (_, i) => ({ ...all.items[1], key: `k${i}`, duration_s: i }))
      const skip = Number(p.skip)
      return { ...all, total: 120, count: 120, items: items.slice(skip, skip + Number(p.limit)) }
    }
    back.db.notify['/notify/cases'] = many
    await settle(PATH)
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^13:12:05/ })).toHaveLength(50))
    await userEvent.click(screen.getAllByRole('button', { name: /^Наступна/ })[0])
    await waitFor(() => expect(mainText()).toContain('51–100'))
    await userEvent.selectOptions(screen.getByRole('combobox'), '10')
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^13:12:05/ })).toHaveLength(10))
    expect(mainText()).toContain('51–60')
  })

  it('say so when the line may no longer be seen', async () => {
    back.db.failing.set('/notify/cases', 404)
    const r = await settle(PATH)
    await screen.findByText('Лінія недоступна')
    await click('button', 'До звіту «Аварії»')
    await arrived(r, '/m/alarms?period=24h&scope=mine')
  })

  it('are left for the summary when the address names none', async () => {
    const r = open('/m/alarms/line?type=x&period=3d')
    await waitFor(() => expect(where(r)).toBe('/m/alarms?period=3d&scope=mine'))
  })
})

describe('the settings', () => {
  const PATH = '/m/alarms/settings'
  const check = (name: string) => screen.findByRole('checkbox', { name })

  it('save an alarm at once, and put it back with a word if that fails', async () => {
    await settle(PATH)
    await userEvent.click(await check('Відмова'))
    await waitFor(() => expect(put).toHaveBeenCalledWith('/notify/settings', { alarm_ids: [5] }, ONCE))
    await waitFor(async () => expect(await check('Відмова')).not.toBeChecked())
    put.mockRejectedValue(new ApiError('timeout', null))
    await userEvent.click(await check('Перепад'))
    await screen.findByText('Не вдалося зберегти. Перевірте звʼязок.')
    expect(await check('Перепад')).toBeChecked()
    put.mockRejectedValue(new ApiError('Вибраної аварії немає в переліку.', 422))
    await userEvent.click(await check('Перепад'))
    await screen.findByText('Не вдалося зберегти. Вибраної аварії немає в переліку.')
  })

  it('send quick taps one after another, the last choice last', async () => {
    let answer = () => {}
    const normal = put.getMockImplementation()!
    put.mockImplementationOnce(async (...args: unknown[]) => {
      await new Promise<void>((resolve) => (answer = resolve))
      return normal(...args)
    })
    await settle(PATH)
    await userEvent.click(await check('Відмова'))
    await userEvent.click(await check('Перепад'))
    await userEvent.click(await check('Відмова'))
    expect(put).toHaveBeenCalledTimes(1)
    await act(async () => answer())
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
    expect(put.mock.calls[1][1]).toEqual({ alarm_ids: [6] })
    await waitFor(async () => expect(await check('Перепад')).not.toBeChecked())
    expect(await check('Відмова')).toBeChecked()
  })

  it('remove a choice of lines, then warn and offer the whole branch', async () => {
    await settle(PATH)
    await screen.findByText('Уся філія, 3 лінії. Нові лінії додаються самі')
    await click('button', 'Прибрати: Філія А')
    await screen.findByText('Поки список порожній, повідомлень не буде.')
    await click('button', /^Уся філія: Філія А/)
    await waitFor(() =>
      expect(put).toHaveBeenLastCalledWith('/notify/settings', {
        scope: { branch_ids: [1], lumg_ids: [], line_ids: [] },
      }, ONCE),
    )
  })

  it('in a browser say where the notifications come, without a download', async () => {
    back.db.failing.set('/notify/app', 404)
    await settle(PATH)
    await screen.findByText('Повідомлення приходять лише в застосунку')
    await waitFor(() => expect(back.get).toHaveBeenCalledWith('/notify/app'))
    expect(screen.queryByText(/Завантажити/)).toBeNull()
    expect(screen.getByRole('switch')).toBeDisabled()
    expect(screen.queryByText('Цей телефон')).toBeNull()
    expect(await check('Перепад')).toBeEnabled()
  })

  it('on an iPhone say only that the app is for Android', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)')
    await settle(PATH)
    await screen.findByText('Застосунок є лише для Android')
    expect(screen.queryByText('Повідомлення приходять лише в застосунку')).toBeNull()
  })

  describe('the app to install', () => {
    const PACKAGE = {
      version: '1.10.0',
      size: 4_404_019,
      sha256: 'ab',
      file_name: 'HLViewer-1.10.0.apk',
    }
    const link = () => screen.queryByRole('link', { name: 'Завантажити для Android' })
    beforeEach(() => void (back.db.notify['/notify/app'] = PACKAGE))

    it('is an ordinary link of this server, with its size and version', async () => {
      await settle(PATH)
      await waitFor(() => expect(link()).not.toBeNull())
      expect(link()).toHaveAttribute('href', '/api/notify/app/download')
      expect(link()).toHaveAttribute('download', 'HLViewer-1.10.0.apk')
      expect(mainText()).toContain('Файл HLViewer-1.10.0.apk, версія 1.10.0, 4,2 МБ.')
    })

    it.each([
      ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)', 5],
      ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5],
    ])('is not offered to %s with a touch screen', async (agent, points) => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent)
      Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: points })
      try {
        await settle(PATH)
        await screen.findByText('Застосунок є лише для Android')
        await check('Перепад')
        expect(link()).toBeNull()
        expect(back.get).not.toHaveBeenCalledWith('/notify/app')
      } finally {
        Reflect.deleteProperty(navigator, 'maxTouchPoints')
      }
    })

    it.each([
      ['1.9.3', true],
      ['1.10', false],
      ['2.0', false],
    ])('is not offered inside the app, whose %s may be old', async (appVersion, old) => {
      installApp({ appVersion })
      await settle(PATH)
      await screen.findByText(appVersion)
      await waitFor(() => expect(back.get).toHaveBeenCalledWith('/notify/app'))
      if (old) await screen.findByText('Є нова версія 1.10.0')
      else await act(() => new Promise<void>((r) => setTimeout(r, 50)))
      expect(screen.queryByText(/^Є нова версія/) !== null).toBe(old)
      expect(link()).toBeNull()
    })
  })

  describe('an app that updates itself', () => {
    const update = (state: string, progress: number | null = null) => ({
      update: { version: '1.10.0', state, progress },
    })
    const install = (state: Record<string, unknown>) => {
      installApp({ appVersion: '1.9.3', ...state })
      app.updateApp = vi.fn()
    }

    it('goes from the offer to the installation', async () => {
      install(update('available'))
      await settle(PATH)
      await screen.findByText('Є нова версія 1.10.0')
      screen.getByText('Зараз встановлено 1.9.3. Налаштування й вибрані лінії збережуться.')
      await click('button', 'Оновити')
      expect(app.updateApp).toHaveBeenCalledTimes(1)
      phoneReports(update('downloading'))
      expect(screen.getByRole('button', { name: 'Завантажуємо...' })).toBeDisabled()
      phoneReports(update('downloading', 42))
      expect(screen.getByRole('button', { name: 'Завантажуємо... 42 %' })).toBeDisabled()
      phoneReports(update('failed'))
      screen.getByText('Не вдалося завантажити оновлення.')
      await click('button', 'Спробувати ще раз')
      phoneReports(update('ready'))
      screen.getByText('Завантажено. Підтвердьте встановлення.')
      await click('button', 'Встановити')
      expect(app.updateApp).toHaveBeenCalledTimes(3)
      phoneReports({ appVersion: '1.10.0', update: null })
      expect(screen.queryByText(/^Є нова версія/)).toBeNull()
    })

    it('is believed about versions, and sends nobody to the browser', async () => {
      back.db.notify['/notify/app'] = { version: '9.0', size: 1, sha256: '', file_name: 'x.apk' }
      install({ update: null })
      await settle(PATH)
      await check('Перепад')
      expect(screen.queryByText(/нова версія/)).toBeNull()
      expect(back.get).not.toHaveBeenCalledWith('/notify/app')
    })

    it('has a mark in the menu, in words', async () => {
      install(update('available'))
      open('/m/overview')
      await click('button', 'Меню')
      expect(await screen.findByRole('button', { name: /^Повідомлення/ })).toHaveTextContent('Є оновлення')
      phoneReports({ update: null })
      expect(screen.queryByText('Є оновлення')).toBeNull()
    })
  })

  it('switch this phone off and on where both permissions are given', async () => {
    installApp({ enabled: true })
    await settle(PATH)
    expect(await screen.findByText('25.12 14:21')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('switch'))
    expect(app.setEnabled).toHaveBeenLastCalledWith(false)
    expect(screen.getByRole('switch')).not.toBeChecked()
    await userEvent.click(screen.getByRole('switch'))
    expect(app.setEnabled).toHaveBeenLastCalledWith(true)
    await click('button', /^Адреса сервера/)
    expect(app.openServerSettings).toHaveBeenCalled()
  })

  it('notice a permission taken away in Android', async () => {
    installApp({ enabled: true })
    await settle(PATH)
    phoneReports({ notifications: 'denied', background: 'restricted' })
    await screen.findByText('Увімкнено, але Android їх не показує')
    await screen.findByText('Android обмежує роботу у фоні')
    await click('button', 'Відкрити налаштування телефону')
    expect(app.openNotificationSettings).toHaveBeenCalled()
  })

  describe('what Android may do to the checks', () => {
    const PAUSE = 'Android може вимкнути повідомлення'
    const SLEEP = 'Android обмежує роботу у фоні'
    const amber = () =>
      screen.queryAllByRole('status').filter((el) => /Android|HLViewer/.test(el.textContent!))

    it('warns of the pause until it is switched off', async () => {
      installApp({ enabled: true, unusedPause: true })
      await settle(PATH)
      await screen.findByText(PAUSE)
      await click('button', 'Відкрити налаштування')
      expect(app.openUnusedAppSettings).toHaveBeenCalled()
      phoneReports({ unusedPause: false })
      expect(screen.queryByText(PAUSE)).toBeNull()
      expect(amber()).toHaveLength(0)
    })

    it('says which battery mode is needed and asks for it at once', async () => {
      installApp({ enabled: true, background: 'restricted' })
      await settle(PATH)
      expect((await screen.findByText(SLEEP)).parentElement).toHaveTextContent('«Без обмежень»')
      await click('button', 'Дозволити роботу у фоні')
      expect(app.requestBackground).toHaveBeenCalled()
    })

    it('says both in one block, each with its button', async () => {
      installApp({ enabled: true, background: 'restricted', unusedPause: true })
      await settle(PATH)
      await screen.findByText('Повідомлення можуть запізнюватися або припинитися')
      expect(amber()).toHaveLength(1)
      const block = within(amber()[0])
      block.getByRole('button', { name: 'Дозволити роботу у фоні' })
      block.getByRole('button', { name: 'Відкрити налаштування' })
      phoneReports({ background: 'allowed' })
      await screen.findByText(PAUSE)
      expect(amber()).toHaveLength(1)
    })

    it.each([
      ['switched off here', { enabled: false, unusedPause: true }],
      ['of an older app', { enabled: true }],
      ['not known', { enabled: true, unusedPause: null }],
    ])('says nothing when %s', async (_, state) => {
      installApp(state)
      await settle(PATH)
      await check('Перепад')
      expect(amber()).toHaveLength(0)
    })

    it('has no button for a method the app does not have', async () => {
      installApp({ enabled: true, unusedPause: true })
      delete (app as Partial<typeof app>).openUnusedAppSettings
      await settle(PATH)
      await screen.findByText(PAUSE)
      expect(screen.queryByRole('button', { name: 'Відкрити налаштування' })).toBeNull()
    })
  })

  it('keep the switch when the app says something unreadable', async () => {
    installApp()
    app.getState.mockReturnValue('{broken')
    await settle(PATH)
    await screen.findByText(/^Застосунок не повідомив свій стан/)
    expect(screen.getByRole('switch')).toBeDisabled()
    expect(await check('Перепад')).toBeEnabled()
  })

  it('without a connection keep the choice on screen but closed', async () => {
    await settle(PATH)
    await check('Перепад')
    back.db.failing.set('/', null)
    await act(() => client.invalidateQueries({ queryKey: ['notify'] }))
    await screen.findByText('Немає звʼязку із сервером')
    expect(await check('Перепад')).toBeDisabled()
  })
})

describe('the choice of lines', () => {
  const PATH = '/m/alarms/settings/lines'
  const box = (name: RegExp) => screen.findByRole('checkbox', { name })

  it('breaks a whole branch up, says so and saves it', async () => {
    const r = await settle(PATH)
    expect(await box(/^Філія А/)).toBeChecked()
    await click('button', 'Показати лінії: ЛУМГ 1')
    expect(screen.queryByText('Кільце')).toBeNull()
    await userEvent.click(await box(/^Нитка 1/))
    expect(await box(/^Філія А/)).toBePartiallyChecked()
    expect(await box(/^Філія А/)).toHaveTextContent('Вибрано 2 з 3')
    expect(await box(/^ЛУМГ 2/)).toHaveTextContent('Увесь ЛУМГ, 1 лінія')
    await screen.findByText(/^Філію вибрано частково/)
    await click('button', 'Зберегти · 2 лінії')
    await arrived(r, '/m/alarms/settings')
    expect(put).toHaveBeenCalledWith('/notify/settings', {
      scope: { branch_ids: [], lumg_ids: [11], line_ids: [2] },
    }, ONCE)
    await screen.findByRole('button', { name: 'Прибрати: Обчислювач 1 · Нитка 2' })
    // The settings were only put underneath: they get a way back of their own.
    await waitFor(() => expect(r.state.location.state?.trail).toHaveLength(1))
    await back1(r)
    await arrived(r, '/m/overview')
  })

  it('finds lines by the calculator too', async () => {
    await settle(PATH)
    await userEvent.type(await screen.findByRole('searchbox'), 'обчислювач 2')
    const found = await screen.findAllByRole('checkbox')
    expect(found).toHaveLength(1)
    expect(found[0]).toHaveTextContent('Нитка 3ЛУМГ 2 · Обчислювач 2 · входить у вибрану філію')
  })

  it('asks before changes are lost, on Back as on the cross', async () => {
    const r = await settle(PATH)
    await userEvent.click(await box(/^ЛУМГ 2/))
    await back1(r)
    let ask = within(await screen.findByRole('dialog', { name: 'Зберегти зміни?' }))
    expect(where(r)).toBe(PATH)
    await userEvent.click(ask.getByRole('button', { name: 'Закрити' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await box(/^ЛУМГ 2/)).not.toBeChecked()
    await new Promise((resolve) => setTimeout(resolve, 550))
    await click('button', 'Закрити')
    ask = within(await screen.findByRole('dialog', { name: 'Зберегти зміни?' }))
    await userEvent.click(ask.getByRole('button', { name: 'Не зберігати' }))
    await arrived(r, '/m/alarms/settings')
    expect(put).not.toHaveBeenCalled()
  })

  it('saves from the question, and stays when that fails', async () => {
    const r = await settle(PATH)
    await userEvent.click(await box(/^ЛУМГ 2/))
    put.mockRejectedValueOnce(new ApiError('timeout', null))
    await back1(r)
    const save = async () => {
      const ask = within(await screen.findByRole('dialog', { name: 'Зберегти зміни?' }))
      await userEvent.click(ask.getByRole('button', { name: 'Зберегти' }))
    }
    await save()
    await screen.findByText('Не вдалося зберегти. Перевірте звʼязок.')
    expect(where(r)).toBe(PATH)
    expect(await box(/^ЛУМГ 2/)).not.toBeChecked()
    await back1(r)
    await save()
    await arrived(r, '/m/alarms/settings')
    expect(settings.scope.lumg_ids).toEqual([10])
  })
})

describe('no types chosen', () => {
  it('is what the menu says, instead of counting no alarms', async () => {
    settings.alarm_ids = []
    open('/m/overview')
    await click('button', 'Меню')
    await screen.findByText('3 лінії · Види аварій не вибрано')
    expect(screen.getByRole('button', { name: /^Аварії/ })).toHaveTextContent('Види аварій не вибрано')
  })
})

describe('the first enabling', () => {
  const start = async (state: Record<string, unknown>) => {
    installApp(state)
    const r = await settle('/m/alarms/settings')
    await waitFor(() => expect(screen.getByRole('switch')).toBeEnabled())
    await userEvent.click(screen.getByRole('switch'))
    await arrived(r, '/m/alarms/settings/setup')
    expect(app.setEnabled).not.toHaveBeenCalled()
    return r
  }

  it('asks for one permission after the other, then for the lines', async () => {
    settings.scope = { branch_ids: [], lumg_ids: [], line_ids: [] }
    settings.lines_total = 0
    const r = await start({ notifications: 'not_asked', background: 'restricted', autostartHint: true })
    expect(screen.queryByRole('button', { name: 'Дозволити роботу у фоні' })).toBeNull()
    await click('button', 'Дозволити повідомлення')
    expect(app.requestNotifications).toHaveBeenCalled()
    phoneReports({ notifications: 'granted' })
    await click('button', 'Дозволити роботу у фоні')
    expect(app.requestBackground).toHaveBeenCalled()
    expect(screen.queryByText(/«Автозапуск»/)).toBeNull()
    phoneReports({ background: 'allowed' })
    await screen.findByText(/«Автозапуск»/)
    await click('button', 'Готово, вибрати лінії')
    expect(app.setEnabled).toHaveBeenCalledWith(true)
    await arrived(r, '/m/alarms/settings/lines')
    await back1(r)
    await arrived(r, '/m/alarms/settings')
    await waitFor(() => expect(screen.getByRole('switch')).toBeChecked())
  })

  it('stays off without the notifications', async () => {
    const r = await start({ notifications: 'denied', background: 'allowed' })
    await screen.findByText('Не дозволено. Без цього повідомлень не буде.')
    await click('button', 'Відкрити налаштування телефону')
    expect(app.openNotificationSettings).toHaveBeenCalled()
    await click('button', 'Не зараз')
    await arrived(r, '/m/alarms/settings')
    expect(app.setEnabled).not.toHaveBeenCalled()
  })

  it('goes on without the background if that is refused', async () => {
    const r = await start({ background: 'restricted' })
    expect(screen.queryByRole('button', { name: 'Продовжити без цього' })).toBeNull()
    await click('button', 'Дозволити роботу у фоні')
    phoneReports({})
    await screen.findByRole('button', { name: 'Спробувати ще раз' })
    await click('button', 'Продовжити без цього')
    expect(app.setEnabled).toHaveBeenCalledWith(true)
    await arrived(r, '/m/alarms/settings')
    await screen.findByText('Android обмежує роботу у фоні')
  })

  it('advises against the pause, but lets everybody finish', async () => {
    const r = await start({ background: 'restricted', unusedPause: true })
    await screen.findByText('Не призупиняти HLViewer')
    // One question at a time.
    expect(screen.queryByRole('button', { name: 'Відкрити налаштування' })).toBeNull()
    phoneReports({ background: 'allowed' })
    await click('button', 'Відкрити налаштування')
    expect(app.openUnusedAppSettings).toHaveBeenCalled()
    // Back from the settings with nothing changed.
    phoneReports({})
    await screen.findByRole('button', { name: 'Готово' })
    phoneReports({ unusedPause: false })
    await screen.findByText('Призупинення вимкнено')
    phoneReports({ unusedPause: true })
    await click('button', 'Готово')
    expect(app.setEnabled).toHaveBeenCalledWith(true)
    await arrived(r, '/m/alarms/settings')
    await screen.findByText('Android може вимкнути повідомлення')
  })

  it('has no third step when there is no pause', async () => {
    await start({ background: 'restricted', unusedPause: false })
    await screen.findByText('Працювати у фоні')
    expect(screen.queryByText('Не призупиняти HLViewer')).toBeNull()
  })

  it('does not exist in a browser', async () => {
    const r = open('/m/alarms/settings/setup')
    await arrived(r, '/m/alarms/settings')
  })
})

describe('the login', () => {
  const login = () =>
    render(
      <MantineProvider env="test">
        <LanguageProvider>
          <MobileLoginPage />
        </LanguageProvider>
      </MantineProvider>,
    )
  it('remembers the person by default in the app only', () => {
    login()
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    cleanup()
    installApp()
    login()
    expect(screen.getByRole('checkbox')).toBeChecked()
  })
})
