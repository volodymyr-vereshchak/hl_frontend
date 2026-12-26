import { vi } from 'vitest'
import { api, ApiError } from '@/lib/apiClient'

/**
 * The backend as the screens see it, in memory: `api.get` is answered from
 * plain arrays. Ranges are compared as DATETIMES, both ends included, exactly
 * like the archive endpoints do (`period >= from AND period <= to`) — a bare
 * '2026-12-16' is midnight of that day.
 */
export interface Row {
  line_id: number
  period: string
  volume?: number
  [key: string]: number | string | null | undefined
}

export const at = (v: unknown) => {
  const text = String(v).replace(' ', 'T')
  return text.length === 10 ? `${text}T00:00:00` : text
}

type Event = string | { period: string; [key: string]: unknown }
const momentOf = (e: Event) => at(typeof e === 'string' ? e : e.period)

export function fakeBackend() {
  const db = {
    branches: [{ id: 1, name: 'Філія А' }] as object[],
    lumgs: [{ id: 10, name: 'ЛУМГ 1', branch_id: 1 }] as object[],
    calcs: [{ id: 100, name: 'Обчислювач 1', lumg_id: 10 }] as object[],
    lines: [] as { id: number; lumg_id?: number }[],
    virtual: [] as object[],
    dpdLines: [] as object[],
    hourly: [] as Row[],
    daily: [] as Row[],
    hourlyDpd: [] as Row[],
    dailyDpd: [] as Row[],
    hourlyVirtual: [] as Row[],
    dailyVirtual: [] as Row[],
    /** Events, one entry each: a moment, or a whole row of the list. */
    edits: [] as Event[],
    alarms: [] as Event[],
    /** Overrides the newest hour; otherwise it is computed. */
    lastPeriod: undefined as string | null | undefined,
    /** Answers of `/notify/…`, or functions of the parameters that make them. */
    notify: {} as Record<string, unknown>,
    /** Endpoints that fail, by prefix, with a status (null = no answer). */
    failing: new Map<string, number | null>(),
  }

  const answer = (endpoint: string, p: Record<string, unknown> = {}): unknown => {
    for (const [prefix, status] of db.failing)
      if (endpoint.startsWith(prefix)) throw new ApiError('failed', status, endpoint)

    if (endpoint in db.notify) {
      const found = db.notify[endpoint]
      return typeof found === 'function' ? found(p) : found
    }
    const ids = p.line_id as number[] | undefined
    const inRange = (period: string) => at(period) >= at(p.from_date) && at(period) <= at(p.to_date)
    const select = (rows: Row[]) =>
      rows.filter((r) => (!ids || ids.includes(r.line_id)) && inRange(r.period))
    const counts = (events: Event[]) =>
      events
        .filter((e) => inRange(momentOf(e)))
        .map((e) => ({ hour_group: `${momentOf(e).slice(0, 13)}:00:00`, record_count: 1 }))
    const list = (events: Event[], base: object) =>
      events
        .filter((e) => inRange(momentOf(e)))
        .map((e) => ({
          line_id: ids?.[0],
          ...base,
          ...(typeof e === 'string' ? null : e),
          period: momentOf(e),
        }))

    const paged = (rows: { period: string }[]) => {
      const newest = rows
        .map((r, i) => ({ id: i + 1, ...r }))
        .sort((a, b) => b.period.localeCompare(a.period) || b.id - a.id)
      if (p.order_by !== 'period' || p.order_dir !== 'desc') throw new Error('unexpected order')
      const skip = Number(p.skip)
      return { total: rows.length, items: newest.slice(skip, skip + Number(p.limit)) }
    }

    switch (endpoint) {
      case '/grmu_branch/':
        return db.branches
      case '/lumgs/':
        return db.lumgs
      case '/gas-volume-calcs/':
        return db.calcs
      case '/gas-volume-calc-types/':
        return []
      case '/lines/':
        return db.lines.filter((l) => p.lumg_id == null || l.lumg_id === p.lumg_id)
      case '/virtual_lines/visible':
        return db.virtual
      case '/dpd_lines/':
        return db.dpdLines
      case '/param/':
        return []
      case '/hourly_last_period/': {
        if (db.lastPeriod !== undefined) return { last_period: db.lastPeriod }
        const stamps = db.hourly.filter((r) => !ids || ids.includes(r.line_id)).map((r) => r.period)
        return { last_period: stamps.sort().pop() ?? null }
      }
      case '/hourly/':
        return select(db.hourly)
      case '/daily/':
        return select(db.daily)
      case '/hourly_dpd/':
        return select(db.hourlyDpd)
      case '/daily_dpd/':
        return select(db.dailyDpd)
      case '/hourly_virtual/':
        return select(db.hourlyVirtual)
      case '/daily_virtual/':
        return select(db.dailyVirtual)
      case '/edit_counts/':
        return counts(db.edits)
      case '/sys_counts/':
        return counts(db.alarms)
      case '/edit/paged/':
        return paged(list(db.edits, { edit_name: 'Зміна', old_value: 0, new_value: 1 }))
      case '/sys/paged/':
        return paged(list(db.alarms, { sys_name: 'Аварія', volume: 0 }))
      case '/edit/':
        return list(db.edits, { edit_name: 'Зміна', old_value: 0, new_value: 1 })
      case '/sys/':
        return list(db.alarms, { sys_name: 'Аварія', volume: 0 })
      default:
        throw new Error(`fakeBackend: unexpected request ${endpoint}`)
    }
  }
  const get = vi
    .spyOn(api, 'get')
    .mockImplementation(
      async (endpoint: string, params?: object) =>
        structuredClone(answer(endpoint, params as Record<string, unknown>)) as never,
    )
  return { db, get }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** `count` hourly rows of a line ending at `last` ('YYYY-MM-DDTHH'), oldest first. */
export function hoursUpTo(
  lineId: number,
  last: string,
  count: number,
  values: (i: number) => Partial<Row> = () => ({ volume: 1 }),
): Row[] {
  const end = Date.parse(`${last}:00:00Z`)
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(end - (count - 1 - i) * 36e5)
    const period = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:00:00`
    return { line_id: lineId, period, ...values(i) }
  })
}

/** What jsdom lacks and Mantine asks for. */
export function browserStubs() {
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  Element.prototype.scrollIntoView ??= () => {}
  Element.prototype.scrollTo ??= (() => {}) as never
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}
