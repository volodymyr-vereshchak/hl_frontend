/**
 * What the alarm screens do when things happen at the wrong moment: answers
 * that come late or not at all, a page nobody looks at, taps before the server
 * has answered, two tabs. The server of these tests keeps the choice and
 * answers when it is told to.
 */
import { act, cleanup, configure, screen, waitFor, within } from '@testing-library/react'
import { onlineManager } from '@tanstack/react-query'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AlarmPeriod, AlarmScope, AlarmSummary, NotifySettings, ScopeIds } from '@/api/notify'
import { api, ApiError } from '@/lib/apiClient'
import { choiceQueue } from '@/lib/notifyChoice'
import { useSelectionStore } from '@/store/selectionStore'
import { browserStubs, fakeBackend } from '@/test/fakeBackend'
import { newClient, renderMobile, type Phone } from '@/test/renderMobile'
import { resetMobileStore } from './mobileStore'

vi.mock('@/features/auth/UserContext', () => ({
  useUser: () => ({ user: { username: 'op', role: 'viewer' }, logout: vi.fn() }),
}))
vi.setConfig({ testTimeout: 60_000 })
configure({ asyncUtilTimeout: 5_000 })

/** Lines 1, 2 in ЛУМГ 10 and 3 in 11, all of branch 1; line 4 in ЛУМГ 20 of branch 2. */
const LINES = [
  { id: 1, lumg: 10, branch: 1 },
  { id: 2, lumg: 10, branch: 1 },
  { id: 3, lumg: 11, branch: 1 },
  { id: 4, lumg: 20, branch: 2 },
]
const linesOf = (s: ScopeIds) =>
  LINES.filter(
    (l) =>
      s.branch_ids.includes(l.branch) || s.lumg_ids.includes(l.lumg) || s.line_ids.includes(l.id),
  ).map((l) => l.id)
const scopeOf = (p: Partial<ScopeIds>): ScopeIds => ({
  branch_ids: [],
  lumg_ids: [],
  line_ids: [],
  ...p,
})
const alarmOf = (id: number) => ({
  id,
  name_uk: `Аварія ${id}`,
  name_ru: `Авария ${id}`,
  description_uk: null,
  description_ru: null,
  default_on: true,
})

function summaryOf(period: AlarmPeriod, scope: AlarmScope, name = 'Нитка 1'): AlarmSummary {
  const total = { count: 1, total_s: 60, ongoing: false }
  const row = {
    ...total,
    line_id: 1,
    line_name: name,
    calc_name: 'О1',
    lumg_id: 10,
    lumg_name: 'ЛУМГ 1',
    branch_id: 1,
    branch_name: 'Філія А',
    first_start: '2026-12-25T13:10:00',
    before_window: false,
    last_end: '2026-12-25T13:11:00',
    data_until: '2026-12-25T14:00:00',
  }
  return {
    period,
    scope,
    as_of: '2026-12-25T14:00:00',
    window_from: '2026-12-22T14:00:00',
    period_from: '2026-12-25T13:00:00',
    period_to: '2026-12-25T14:00:00',
    update: {
      at: '2026-12-25T14:18:00',
      hours_from: '2026-12-25T13:00:00',
      hours_to: '2026-12-25T14:00:00',
    },
    lines_total: 3,
    lines_with_alarms: 1,
    lines_ongoing: 0,
    alarms: [{ ...alarmOf(5), ...total, lines: [row] }],
  }
}

let back: ReturnType<typeof fakeBackend>
/** What the server has saved. */
let saved: { alarm_ids: number[]; scope: ScopeIds }
/** The presence of these on the server; others are refused, as the real one does. */
let known: { alarms: number[]; lines: number[] }
/** Answers held back, in the order asked for; null when they come at once. */
let held: { what: string; answer: () => void; fail: (e: ApiError) => void }[] | null
let puts: Record<string, unknown>[]
let seen: ReturnType<typeof vi.fn<(token: string) => void>>

const settings = (): NotifySettings =>
  structuredClone({
    ...saved,
    alarms_configured: true,
    scope_configured: true,
    lines_total: linesOf(saved.scope).length,
    alarms: known.alarms.map(alarmOf),
  })
/** Answers at once, or when the test says so. */
function reply<T>(what: string, make: () => T): Promise<T> {
  if (!held) return Promise.resolve().then(make)
  const queue = held
  return new Promise((resolve, reject) => {
    queue.push({
      what,
      answer: () => {
        try {
          resolve(make())
        } catch (e) {
          reject(e)
        }
      },
      fail: reject,
    })
  })
}
/** The oldest answer held back whose name begins so. */
async function release(what: string, error?: ApiError) {
  await waitFor(() => expect(held!.some((h) => h.what.startsWith(what))).toBe(true))
  const [one] = held!.splice(
    held!.findIndex((h) => h.what.startsWith(what)),
    1,
  )
  await act(async () => (error ? one.fail(error) : one.answer()))
}

/** Everything held back, and whatever is asked for from now on. */
async function free() {
  const rest = held!
  held = null
  await act(async () => rest.forEach((h) => h.answer()))
}

let visibility: DocumentVisibilityState = 'visible'
function look(state: DocumentVisibilityState) {
  visibility = state
  act(() => void document.dispatchEvent(new Event('visibilitychange', { bubbles: true })))
}

beforeAll(() => {
  browserStubs()
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
})
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 25, 14, 30) })
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  visibility = 'visible'
  resetMobileStore()
  useSelectionStore.setState({ branchId: 1, lineId: null, lineMeta: null, groupSel: null })
  held = null
  puts = []
  saved = { alarm_ids: [5, 6], scope: scopeOf({ branch_ids: [1] }) }
  known = { alarms: [5, 6], lines: [1, 2, 3, 4] }
  back = fakeBackend()
  back.db.lastPeriod = '2026-12-25T13:00:00'
  back.db.branches = [
    { id: 1, name: 'Філія А' },
    { id: 2, name: 'Філія Б' },
  ]
  back.db.lumgs = [
    { id: 10, name: 'ЛУМГ 1', branch_id: 1 },
    { id: 11, name: 'ЛУМГ 2', branch_id: 1 },
    { id: 20, name: 'ЛУМГ 3', branch_id: 2 },
  ]
  back.db.calcs = [10, 11, 20].map((id) => ({ id: id * 10, name: `О${id}`, lumg_id: id }))
  back.db.lines = LINES.map((l) => ({
    id: l.id,
    name: `Нитка ${l.id}`,
    lumg_id: l.lumg,
    gas_volume_calc_id: l.lumg * 10,
  }))
  back.db.notify = {
    '/notify/settings': settings,
    '/notify/summary': (p: { period: AlarmPeriod; scope: AlarmScope }) =>
      summaryOf(p.period, p.scope),
  }
  const plain = back.get.getMockImplementation()!
  back.get.mockImplementation((url, params) => {
    if (!url.startsWith('/notify/')) return plain(url, params)
    const name = [url.slice(8), params?.period, params?.scope].filter(Boolean).join(' ')
    return reply(name, () => plain(url, params)) as never
  })
  vi.spyOn(api, 'put').mockImplementation(async (_url, data) => {
    const body = structuredClone(data) as Partial<typeof saved>
    puts.push(body)
    return reply('put', () => {
      const refused =
        body.alarm_ids?.some((id) => !known.alarms.includes(id)) ||
        body.scope?.line_ids.some((id) => !known.lines.includes(id))
      if (refused) throw new ApiError('Оновіть сторінку', 422)
      saved = { ...saved, ...body }
      return settings()
    }) as never
  })
  seen = vi.fn<(token: string) => void>()
  const unseen = { period: 'last', token: '7' }
  window.HLViewerApp = { getState: () => JSON.stringify({ unseen }), alarmsSeen: seen }
})
afterEach(() => {
  cleanup()
  delete window.HLViewerApp
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const click = async (role: string, name: string | RegExp) =>
  userEvent.click(await screen.findByRole(role, { name }))
const box = (name: string | RegExp) => screen.findByRole('checkbox', { name })
const settled = async (phone: Phone, depth = 1) => {
  await waitFor(() => expect(phone.trail()).toHaveLength(depth))
  return phone
}
const open = (path: string, client = newClient()) => settled(renderMobile(path, client))
const pause = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)))

// ─── Seen ─────────────────────────────────────────────────────────────────────

describe('alarms are seen', () => {
  const MINE = '/m/alarms?period=last&scope=mine'

  it('only by somebody: an answer that comes to a hidden page waits for them', async () => {
    held = []
    await open(MINE)
    look('hidden')
    await release('summary last mine')
    await screen.findByRole('button', { name: /^О1 · Нитка 1/ })
    expect(seen).not.toHaveBeenCalled()
    vi.setSystemTime(new Date(2026, 11, 25, 14, 31))
    look('visible')
    // Asked anew first: what came to the hidden page may be hours old.
    expect(seen).not.toHaveBeenCalled()
    await release('summary last mine')
    await waitFor(() => expect(seen).toHaveBeenCalledTimes(1))
  })

  it('not when the page is looked at again without a connection', async () => {
    held = []
    await open(MINE)
    look('hidden')
    await release('summary last mine')
    vi.setSystemTime(new Date(2026, 11, 25, 14, 31))
    look('visible')
    await release('summary last mine', new ApiError('timeout', null))
    await screen.findByText('Немає звʼязку із сервером')
    expect(seen).not.toHaveBeenCalled()
  })

  it('not by a late answer of the filter just left, for mine and for all', async () => {
    held = []
    await open(MINE)
    await click('button', 'Усі')
    await release('summary last mine')
    await release('summary last all')
    await screen.findByRole('button', { name: /^О1 · Нитка 1/ })
    expect(seen).not.toHaveBeenCalled()
    // Back to mine: the answer is known by now, but nobody has been given it.
    await click('button', 'Мої')
    await screen.findByRole('button', { name: /^О1 · Нитка 1/ })
    expect(seen).not.toHaveBeenCalled()
    await release('summary last mine')
    await waitFor(() => expect(seen).toHaveBeenCalledTimes(1))
  })

  it('not by the answer of one period while another one is on the screen', async () => {
    held = []
    await open(MINE)
    await click('button', '24 години')
    await release('summary last mine')
    await pause(50)
    expect(seen).not.toHaveBeenCalled()
    await release('summary 24h mine', new ApiError('failed', 500))
    await screen.findByText('Сервер відповів помилкою (500).')
    expect(seen).not.toHaveBeenCalled()
  })

  it('not by what the menu asked for, nor by the cases or the settings', async () => {
    const phone = renderMobile('/m/overview')
    await click('button', 'Меню')
    await screen.findByText(/^Ваші лінії: з аваріями 1/)
    await click('button', /^Повідомлення/)
    await waitFor(() => expect(phone.where()).toBe('/m/alarms/settings'))
    await box('Аварія 5')
    expect(seen).not.toHaveBeenCalled()
  })

  it('not by what the menu had fetched before, shown until the answer is here', async () => {
    renderMobile('/m/overview', newClient(30_000))
    await click('button', 'Меню')
    await screen.findByText(/^Ваші лінії: з аваріями 1/)
    held = []
    await click('button', /^Аварії/)
    await screen.findByRole('button', { name: /^О1 · Нитка 1/ })
    expect(seen).not.toHaveBeenCalled()
    await release('summary last mine')
    await waitFor(() => expect(seen).toHaveBeenCalledTimes(1))
  })
})

// ─── Settings ─────────────────────────────────────────────────────────────────

describe('the choice is not lost', () => {
  const PATH = '/m/alarms/settings'
  const ticked = async () =>
    (await screen.findAllByRole('checkbox', { name: /^Аварія/ }))
      .filter((el) => el.getAttribute('aria-checked') === 'true')
      .map((el) => Number(el.textContent!.replace(/\D/g, '')))

  it('the screen agrees with the server after quick taps with failures among them', async () => {
    known.alarms = [5, 6, 7, 8]
    for (const failing of [[0], [1], [0, 1], [2]]) {
      saved = { alarm_ids: [5, 6], scope: scopeOf({ branch_ids: [1] }) }
      held = null
      const phone = await open(PATH)
      await box('Аварія 5')
      held = []
      for (const id of [5, 7, 8, 5, 6]) await userEvent.click(await box(`Аварія ${id}`))
      let n = 0
      // The answers one by one, until there are no more requests.
      for (;;) {
        await pause(30)
        const next = held.find((h) => h.what === 'put') ?? held[0]
        if (!next) break
        held.splice(held.indexOf(next), 1)
        const lost = next.what === 'put' && failing.includes(n++)
        await act(async () => (lost ? next.fail(new ApiError('timeout', null)) : next.answer()))
      }
      expect(await ticked(), `failing ${failing}`).toEqual([...saved.alarm_ids].sort())
      if (n && failing.includes(n - 1)) await screen.findByText(/^Не вдалося зберегти/)
      else expect(saved.alarm_ids).toEqual([5, 7, 8])
      phone.unmount()
    }
  })

  it('a change of the lines queued behind a refused alarm is taken back in sight', async () => {
    await open(PATH)
    await box('Аварія 5')
    held = []
    await userEvent.click(await box('Аварія 5'))
    await click('button', 'Прибрати: Філія А')
    await release('put', new ApiError('Оновіть сторінку', 422))
    await free()
    await screen.findByText('Не вдалося зберегти. Оновіть сторінку')
    await screen.findByRole('button', { name: 'Прибрати: Філія А' })
    expect(saved.scope.branch_ids).toEqual([1])
  })

  it('a branch removed a moment ago does not come back from the choice of lines', async () => {
    saved.scope = scopeOf({ branch_ids: [1, 2] })
    const phone = await open(PATH)
    await screen.findByRole('button', { name: 'Прибрати: Філія Б' })
    held = []
    await click('button', 'Прибрати: Філія Б')
    // The server has not answered yet.
    await click('button', 'Змінити лінії')
    await waitFor(() => expect(phone.where()).toBe('/m/alarms/settings/lines'))
    await click('button', 'Показати лінії: ЛУМГ 1')
    await userEvent.click(await box(/^Нитка 1/))
    await release('put')
    await free()
    expect(saved.scope.branch_ids).toEqual([1])
    await click('button', /^Зберегти/)
    await waitFor(() => expect(puts).toHaveLength(2))
    expect(saved.scope).toEqual(scopeOf({ lumg_ids: [11], line_ids: [2] }))
  })

  it('a failure is told even if the settings were left before it came', async () => {
    const phone = renderMobile('/m/overview')
    await click('button', 'Меню')
    await click('button', /^Повідомлення/)
    await box('Аварія 5')
    held = []
    await userEvent.click(await box('Аварія 5'))
    await phone.back()
    await waitFor(() => expect(phone.where()).toBe('/m/overview'))
    await release('put', new ApiError('timeout', null))
    await free()
    await click('button', 'Меню')
    await click('button', /^Повідомлення/)
    await box('Аварія 5')
    expect(saved.alarm_ids).toEqual([5, 6])
    expect(screen.queryByText(/^Не вдалося зберегти/)).not.toBeNull()
  })

  it('two tabs, or two phones, do not undo each other', async () => {
    await open(PATH, newClient(30_000))
    await box('Аварія 5')
    // The other tab, a minute later: the first alarm is no longer wanted.
    saved.alarm_ids = [6]
    vi.setSystemTime(new Date(2026, 11, 25, 14, 32))
    look('hidden')
    look('visible')
    await pause(100)
    await userEvent.click(await box('Аварія 6'))
    await waitFor(() => expect(puts).toHaveLength(1))
    await pause(50)
    expect(saved.alarm_ids).toEqual([])
  })

  it('an older answer that arrives after the saved one does not replace it', async () => {
    const phone = await open(PATH)
    await box('Аварія 5')
    held = []
    await userEvent.click(await box('Аварія 5'))
    // Asked for while the choice is being saved, and read before it was.
    const before = settings()
    back.db.notify['/notify/settings'] = before
    await click('button', 'Меню')
    await release('put')
    await release('settings')
    back.db.notify['/notify/settings'] = settings
    await free()
    await phone.back()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(saved.alarm_ids).toEqual([6])
    expect(await box('Аварія 5')).not.toBeChecked()
  })
})

// ─── Lines ────────────────────────────────────────────────────────────────────

describe('the lines sent are the lines shown', () => {
  const PATH = '/m/alarms/settings/lines'
  const openAll = async () => {
    for (const name of ['ЛУМГ 1', 'ЛУМГ 2', 'ЛУМГ 3'])
      await click('button', `Показати лінії: ${name}`)
  }
  const shown = () =>
    screen
      .getAllByRole('checkbox', { name: /^Нитка/ })
      .filter((el) => el.getAttribute('aria-checked') === 'true')
      .map((el) => Number(/\d+/.exec(el.textContent!)![0]))

  it.each([
    ['a branch broken up', ['Нитка 1', 'ЛУМГ 3']],
    ['a ЛУМГ broken up and taken whole again', ['ЛУМГ 1', 'ЛУМГ 1', 'Нитка 2', 'ЛУМГ 1']],
    ['a branch taken after its parts', ['Нитка 4', 'Філія Б', 'Філія А', 'Нитка 3']],
    ['one line left of everything', ['Філія А', 'Нитка 2']],
  ])('%s', async (_, taps) => {
    const phone = await open(PATH)
    await box(/^Філія А/)
    await openAll()
    for (const name of taps) await userEvent.click(await box(new RegExp(`^${name}`)))
    const ids = shown()
    await click('button', new RegExp(`^Зберегти · ${ids.length} ліні`))
    await waitFor(() => expect(phone.where()).toBe('/m/alarms/settings'))
    expect(linesOf(puts[0].scope as ScopeIds)).toEqual(ids)
  })

  it('a line unticked in the search is unticked in the tree as well', async () => {
    await open(PATH)
    const search = await screen.findByRole('searchbox')
    await userEvent.type(search, 'нитка 3')
    await userEvent.click(await box(/^Нитка 3/))
    await screen.findByText(/^Філію вибрано частково/)
    await userEvent.clear(search)
    await openAll()
    expect(shown()).toEqual([1, 2])
    expect(await box(/^ЛУМГ 2/)).not.toBeChecked()
  })

  it('nothing chosen can be saved, and says no number', async () => {
    const phone = await open(PATH)
    await userEvent.click(await box(/^Філія А/))
    await click('button', 'Зберегти')
    await waitFor(() => expect(phone.where()).toBe('/m/alarms/settings'))
    expect(puts).toEqual([{ scope: scopeOf({}) }])
    await screen.findByText('Лінії не вибрано')
  })

  it('a line deleted meanwhile, which the tree does not show, does not block saving', async () => {
    saved.scope = scopeOf({ line_ids: [1, 99] })
    const phone = await open(PATH)
    await openAll()
    expect(shown()).toEqual([1])
    await userEvent.click(await box(/^Нитка 2/))
    // The real server forgets the line together with its row.
    saved.scope = scopeOf({ line_ids: [1] })
    for (let attempt = 0; attempt < 2; attempt++) {
      if (phone.where() !== PATH) break
      await click('button', 'Зберегти · 2 лінії')
      await pause(300)
    }
    expect(puts[puts.length - 1]).toEqual({ scope: scopeOf({ line_ids: [1, 2] }) })
    expect(phone.where()).toBe('/m/alarms/settings')
  })
})

// ─── Back ─────────────────────────────────────────────────────────────────────

describe('the way back', () => {
  const NOTIFIED = '/m/alarms?period=3d&scope=mine&open=all'
  const at = (phone: Phone, path: string) => waitFor(() => expect(phone.where()).toBe(path))

  it('from the settings leads to the archive the menu was opened on', async () => {
    const phone = renderMobile('/m/overview')
    await click('button', 'Добовий')
    await waitFor(() => expect(phone.where()).toMatch(/^\/m\/archive\/daily/))
    const archive = phone.where()
    await click('button', 'Меню')
    await click('button', /^Повідомлення/)
    await at(phone, '/m/alarms/settings')
    await phone.back()
    await at(phone, archive)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('from the choice of lines leads to the summary that offered it, asked anew', async () => {
    saved.scope = scopeOf({})
    back.db.notify['/notify/summary'] = (p: { period: AlarmPeriod; scope: AlarmScope }) => ({
      ...summaryOf(p.period, p.scope),
      ...(linesOf(saved.scope).length ? null : { lines_total: 0, alarms: [], as_of: null }),
    })
    const phone = await open('/m/alarms?period=24h&scope=mine&open=all')
    await click('button', 'Вибрати лінії')
    await at(phone, '/m/alarms/settings/lines')
    await userEvent.click(await box(/^Філія А/))
    await click('button', /^Зберегти/)
    await at(phone, '/m/alarms?period=24h&scope=mine&open=all')
    await screen.findByRole('button', { name: /^О1 · Нитка 1/ })
    await phone.back()
    await at(phone, '/m/overview')
  })

  it('an address of a notification over the summary shows it, open, with the overview under it', async () => {
    const phone = await open('/m/alarms?period=24h&scope=all&open=all')
    // Folded by hand: that was another visit.
    await click('button', /^.?Аварія 5/)
    expect(screen.queryByRole('button', { name: /^О1 · Нитка 1/ })).toBeNull()
    await act(() => phone.router.navigate(NOTIFIED))
    await waitFor(() => expect(phone.trail()).toEqual(['overview']))
    await at(phone, NOTIFIED)
    await screen.findByRole('button', { name: /^О1 · Нитка 1/ })
    await phone.back()
    await at(phone, '/m/overview')
  })

  it('the very same address again changes nothing but the freshness', async () => {
    const phone = await open(NOTIFIED)
    await act(() => phone.router.navigate(NOTIFIED, { replace: true }))
    await waitFor(() => expect(phone.trail()).toEqual(['overview']))
    await at(phone, NOTIFIED)
    await screen.findByRole('button', { name: /^О1 · Нитка 1/ })
    await phone.back()
    await at(phone, '/m/overview')
  })

  it('a double tap on a line opens its cases once', async () => {
    const phone = await open(NOTIFIED)
    const row = await screen.findByRole('button', { name: /^О1 · Нитка 1/ })
    act(() => {
      row.click()
      row.click()
    })
    await waitFor(() => expect(phone.trail()).toEqual(['overview', 'alarms']))
    await phone.back()
    await at(phone, NOTIFIED)
  })

  it.each([
    '/m//evil.example',
    '/m/alarms//evil.example',
    '/m/alarms/settings/x',
    '/m/https://evil.example',
  ])('an address like %s stays inside', async (path) => {
    const phone = renderMobile(path)
    await waitFor(() => expect(phone.where()).toBe('/m/overview'))
  })

  it.each([1, 2, 3])(
    'never leads through one screen twice, whatever is opened (walk %i)',
    async (seed) => {
      const phone = await open(NOTIFIED)
      let n = seed * 7919
      const pick = (max: number) => (n = (n * 48271) % 2147483647) % max
      const steps: (() => Promise<void>)[] = [
        () => click('button', 'Меню').then(() => click('button', /^Аварії/)),
        () => click('button', 'Меню').then(() => click('button', /^Повідомлення/)),
        () => click('button', 'Огляд'),
        () => click('button', 'Меню').then(() => phone.back()),
        async () => {
          if (phone.trail().length > 1) await phone.back()
        },
      ]
      const walked: number[] = []
      for (let i = 0; i < 14; i++) {
        const step = pick(steps.length)
        walked.push(step)
        await steps[step]()
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        await pause(40)
        const { sheet } = (phone.router.state.location.state ?? {}) as { sheet?: unknown }
        const trail = phone.trail()
        expect(sheet, `walk ${walked}`).toBeUndefined()
        expect(new Set(trail).size, `walk ${walked}: ${trail}`).toBe(trail.length)
      }
      for (let depth = phone.trail().length; depth > 0; depth--) {
        expect(phone.trail(), `walk ${walked}`).toHaveLength(depth)
        await phone.back()
        await pause(20)
      }
      expect(phone.where(), `walk ${walked}`).toBe('/m/overview')
    },
  )

  it('from the cases finds the summary scrolled as it was', async () => {
    const phone = await open(NOTIFIED)
    await screen.findByRole('button', { name: /^О1 · Нитка 1/ })
    const main = screen.getByRole('main')
    act(() => {
      main.scrollTop = 140
      main.dispatchEvent(new Event('scroll'))
    })
    await click('button', /^О1 · Нитка 1/)
    await waitFor(() => expect(phone.trail()).toHaveLength(2))
    await phone.back()
    await at(phone, NOTIFIED)
    await waitFor(() => expect(screen.getByRole('main').scrollTop).toBe(140))
    expect(within(screen.getByRole('main')).getByRole('button', { name: /^О1 · Нитка 1/ })).toBeVisible()
  })
})

// ─── What the app has announced ───────────────────────────────────────────────

describe('exactly the announced alarms become seen', () => {
  const at = (phone: Phone, path: string) => waitFor(() => expect(phone.where()).toBe(path))
  const ROW = { name: /^О1 · Нитка 1/ }
  let unseen: { period: string; token: string } | null
  const announce = (next: typeof unseen) => {
    unseen = next
    act(() => void window.dispatchEvent(new Event('hlviewer-app-state')))
  }
  const summaries = () => back.get.mock.calls.filter(([url]) => url === '/notify/summary').length
  beforeEach(() => {
    unseen = { period: 'last', token: '1' }
    window.HLViewerApp = { getState: () => JSON.stringify({ unseen }), alarmsSeen: seen }
  })

  it('a token given out after the request needs a request of its own', async () => {
    held = []
    await open('/m/alarms?period=last&scope=mine')
    await waitFor(() => expect(held).toHaveLength(1))
    announce({ period: 'last', token: '2' })
    await release('summary last mine')
    await screen.findByRole('button', ROW)
    expect(seen).not.toHaveBeenCalled()
    await release('summary last mine')
    await waitFor(() => expect(seen.mock.calls).toEqual([['2']]))
  })

  it('new ones come into the open summary by themselves', async () => {
    await open('/m/alarms?period=24h&scope=mine&open=all')
    await waitFor(() => expect(seen.mock.calls).toEqual([['1']]))
    announce(null)
    back.db.notify['/notify/summary'] = summaryOf('24h', 'mine', 'Нитка 9')
    announce({ period: '24h', token: '2' })
    await screen.findByRole('button', { name: /^О1 · Нитка 9/ })
    await waitFor(() => expect(seen.mock.calls).toEqual([['1'], ['2']]))
  })

  it('a hidden page neither asks nor confirms', async () => {
    await open('/m/alarms?period=24h&scope=mine&open=all')
    await waitFor(() => expect(seen).toHaveBeenCalledTimes(1))
    // The screen is mounted anew once the overview is underneath, and asks again.
    await waitFor(() => expect(summaries()).toBe(2))
    await pause(100)
    look('hidden')
    seen.mockClear()
    const asked = summaries()
    announce({ period: '24h', token: '2' })
    await pause(50)
    expect(summaries()).toBe(asked)
    expect(seen).not.toHaveBeenCalled()
    look('visible')
    await waitFor(() => expect(seen).toHaveBeenLastCalledWith('2'))
  })

  it('a period too short confirms nothing and offers the longer one', async () => {
    unseen = { period: '3d', token: '5' }
    const phone = await open('/m/alarms?period=24h&scope=mine&open=all')
    await screen.findByRole('button', ROW)
    await pause(50)
    expect(seen).not.toHaveBeenCalled()
    expect(phone.where()).toBe('/m/alarms?period=24h&scope=mine&open=all')
    await click('button', 'Є непереглянуті аварії')
    await at(phone, '/m/alarms?period=3d&scope=mine&open=all')
    await waitFor(() => expect(seen.mock.calls).toEqual([['5']]))
    expect(screen.queryByRole('button', { name: 'Є непереглянуті аварії' })).toBeNull()
  })

  it('an app that says nothing of them is told nothing', async () => {
    window.HLViewerApp = { getState: () => '{}', alarmsSeen: seen }
    await open('/m/alarms?period=3d&scope=mine&open=all')
    await screen.findByRole('button', ROW)
    await pause(50)
    expect(seen).not.toHaveBeenCalled()
  })

  it('the menu leads to the period that has them, from anywhere', async () => {
    unseen = { period: '3d', token: '5' }
    const WANTED = '/m/alarms?period=3d&scope=mine&open=all'
    const phone = renderMobile('/m/overview')
    const viaMenu = async () => {
      await click('button', 'Меню')
      await click('button', /^Аварії/)
      await at(phone, WANTED)
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(phone.trail()).toEqual(['overview'])
    }
    await viaMenu()
    // On the summary itself, showing something else.
    await click('button', 'Усі')
    await at(phone, '/m/alarms?period=3d&scope=all')
    await viaMenu()
    // From the settings on top of it.
    await click('button', '24 години')
    await at(phone, '/m/alarms?period=24h&scope=mine')
    await click('button', 'Налаштувати')
    await at(phone, '/m/alarms/settings')
    await viaMenu()
    await phone.back()
    await at(phone, '/m/overview')
  })
})

// ─── Another choice ───────────────────────────────────────────────────────────

describe('after another choice', () => {
  const PATH = '/m/alarms/settings'
  const ROW = { name: /^О1 · Нитка 1/ }

  it('nothing of the old one is drawn, nor said of the new one', async () => {
    const phone = await open('/m/alarms?period=24h&scope=mine&open=all', newClient(30_000))
    await screen.findByRole('button', ROW)
    await click('button', 'Налаштувати')
    await userEvent.click(await box('Аварія 5'))
    await waitFor(() => expect(saved.alarm_ids).toEqual([6]))
    held = []
    await phone.back()
    await waitFor(() => expect(phone.where()).toMatch(/^\/m\/alarms\?/))
    await pause(50)
    expect(screen.queryByRole('button', ROW)).toBeNull()
    expect(screen.queryByText('Аварій немає')).toBeNull()
    await free()
    await screen.findByRole('button', ROW)
  })

  it('an answer asked for before the save does not come back', async () => {
    const phone = await open('/m/alarms?period=24h&scope=mine&open=all')
    await screen.findByRole('button', ROW)
    await click('button', 'Налаштувати')
    await box('Аварія 5')
    held = []
    await userEvent.click(await box('Аварія 5'))
    await phone.back()
    // Asked for on arrival, with the save still on its way.
    await waitFor(() => expect(held!.some((h) => h.what.startsWith('summary 24h'))).toBe(true))
    await release('put')
    await release('summary 24h')
    await pause(50)
    expect(screen.queryByRole('button', ROW)).toBeNull()
    await free()
    await screen.findByRole('button', ROW)
  })

  it('made on another device, the lines are chosen on top of it', async () => {
    const phone = await open(`${PATH}/lines`)
    await click('button', 'Показати лінії: ЛУМГ 1')
    await userEvent.click(await box(/^Нитка 1/))
    // Meanwhile the other phone takes the second branch as well.
    saved.scope = scopeOf({ branch_ids: [1, 2] })
    vi.setSystemTime(new Date(2026, 11, 25, 14, 35))
    await click('button', /^Зберегти/)
    await waitFor(() => expect(phone.where()).toBe(PATH))
    expect(linesOf(saved.scope)).toEqual([2, 3, 4])
  })

  it('a queue left behind is neither sent nor told to the next user', async () => {
    const client = newClient()
    const first = await open(PATH, client)
    await box('Аварія 5')
    held = []
    await userEvent.click(await box('Аварія 5'))
    await userEvent.click(await box('Аварія 6'))
    const [late] = held.filter((h) => h.what === 'put')
    first.unmount()
    choiceQueue(client).reset()
    client.clear()
    held = null
    await open(PATH, client)
    expect(await box('Аварія 5')).toBeChecked()
    // The first user's answer: theirs has no alarms at all.
    saved.alarm_ids = []
    await act(async () => late.answer())
    await pause(50)
    expect(puts).toHaveLength(1)
    expect(await box('Аварія 5')).toBeChecked()
    expect(screen.queryByText(/^Не вдалося зберегти/)).toBeNull()
  })

  it('a failure once seen is not told again', async () => {
    const phone = renderMobile('/m/overview')
    const settingsFromMenu = async () => {
      await click('button', 'Меню')
      await click('button', /^Повідомлення/)
      await box('Аварія 5')
    }
    await settingsFromMenu()
    held = []
    await userEvent.click(await box('Аварія 5'))
    await release('put', new ApiError('timeout', null))
    await free()
    await screen.findByText(/^Не вдалося зберегти/)
    await phone.back()
    await waitFor(() => expect(phone.where()).toBe('/m/overview'))
    await settingsFromMenu()
    expect(screen.queryByText(/^Не вдалося зберегти/)).toBeNull()
  })

  it('a refusal asks for the settings and the lines anew', async () => {
    saved.scope = scopeOf({ line_ids: [1, 2] })
    await open(PATH)
    await screen.findByRole('button', { name: 'Прибрати: О10 · Нитка 2' })
    // Deleted after the tree was loaded.
    known.lines = [1, 3, 4]
    back.db.lines = back.db.lines.filter((l) => (l as { id: number }).id !== 2)
    await click('button', 'Прибрати: О10 · Нитка 1')
    await screen.findByText(/^Не вдалося зберегти/)
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Прибрати: О10 · Нитка 2' })).toBeNull(),
    )
    await click('button', 'Прибрати: О10 · Нитка 1')
    await waitFor(() => expect(saved.scope).toEqual(scopeOf({})))
  })

  it('a tree that could not be refreshed takes nothing out of the choice', async () => {
    saved.scope = scopeOf({ line_ids: [1, 99] })
    known.lines.push(99)
    const client = newClient()
    await open(PATH, client)
    await screen.findByRole('button', { name: 'Прибрати: О10 · Нитка 1' })
    back.db.failing.set('/line', null)
    await act(() => client.invalidateQueries({ queryKey: ['tree'] }))
    await click('button', 'Прибрати: О10 · Нитка 1')
    await waitFor(() => expect(saved.scope).toEqual(scopeOf({ line_ids: [99] })))
  })
})

// ─── The line screen while it saves ───────────────────────────────────────────

describe('a save that takes long', () => {
  const PATH = '/m/alarms/settings/lines'
  const at = (phone: Phone, path: string) => waitFor(() => expect(phone.where()).toBe(path))
  const change = async () => {
    const phone = await open(PATH)
    await userEvent.click(await box(/^ЛУМГ 2/))
    held = []
    return phone
  }
  const NEXT = { branch_ids: [], lumg_ids: [10], line_ids: [] }
  afterEach(() => onlineManager.setOnline(true))

  it('leads nobody out of the screen gone to meanwhile', async () => {
    const phone = await change()
    await click('button', /^Зберегти/)
    await screen.findByText('Зберігаємо...')
    await phone.back()
    await at(phone, '/m/alarms/settings')
    await waitFor(() => expect(phone.trail()).toEqual(['overview']))
    await release('put')
    await free()
    await pause(700)
    expect(phone.where()).toBe('/m/alarms/settings')
    expect(saved.scope).toEqual(NEXT)
  })

  it('keeps its question open until the end', async () => {
    const phone = await change()
    await phone.back()
    const ask = within(await screen.findByRole('dialog', { name: 'Зберегти зміни?' }))
    await userEvent.click(ask.getByRole('button', { name: 'Зберегти' }))
    await userEvent.keyboard('{Escape}')
    await pause(50)
    expect(ask.getByRole('button', { name: 'Закрити' })).toBeDisabled()
    expect(phone.where()).toBe(PATH)
    await release('put')
    await free()
    await at(phone, '/m/alarms/settings')
    expect(saved.scope).toEqual(NEXT)
  })

  it('is not begun without a network', async () => {
    const phone = await change()
    await free()
    act(() => onlineManager.setOnline(false))
    vi.setSystemTime(new Date(2026, 11, 25, 14, 40))
    // Whoever asks all the same is answered at once.
    await act(async () => {
      expect(await choiceQueue(phone.client).save(() => ({ alarm_ids: [] }))).toBe(false)
    })
    await screen.findByText(/^Не вдалося зберегти/)
    expect(await screen.findByRole('button', { name: /^Зберегти/ })).toBeDisabled()
    expect(screen.queryByText('Зберігаємо...')).toBeNull()
    expect(puts).toEqual([])
  })
})

it('a chosen ЛУМГ without lines has its row, and is given up only by hand', async () => {
  back.db.lumgs.push({ id: 12, name: 'ЛУМГ Новий', branch_id: 1 })
  saved.scope = scopeOf({ lumg_ids: [12], line_ids: [1] })
  await open('/m/alarms/settings')
  await screen.findByText('Філія А · увесь ЛУМГ, 0 ліній. Нові лінії додаються самі')
  await click('button', 'Прибрати: О10 · Нитка 1')
  await waitFor(() => expect(saved.scope).toEqual(scopeOf({ lumg_ids: [12] })))
  await click('button', 'Прибрати: ЛУМГ Новий')
  await waitFor(() => expect(saved.scope).toEqual(scopeOf({})))
})
