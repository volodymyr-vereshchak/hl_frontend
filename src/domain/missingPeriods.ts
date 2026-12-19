/**
 * Which days or hours an archive should hold, and which of them are absent.
 *
 * The API leaves a missing row out without a word. Here the expected periods
 * are listed and the rows are laid over them, so a hole can be shown and
 * counted.
 *
 * Keys are wall-clock strings, 'YYYY-MM-DD' for a gas day and 'YYYY-MM-DDTHH'
 * for an hour, the same clock the archive is written in.
 */
import type { ArchiveRow } from '@/api/entities'
import { addDays, commercialDayOf, commercialHourlyRange } from './commercialDay'
import { gasDayOf, localDate, type GasPeriod, type PeriodKind } from './gasPeriod'

const pad = (n: number) => String(n).padStart(2, '0')

export const periodKey = (period: string, kind: PeriodKind) =>
  kind === 'daily' ? period.slice(0, 10) : period.slice(0, 13).replace(' ', 'T')

/** 'YYYY-MM-DDTHH' of a local moment. */
export const hourKey = (d: Date) => `${localDate(d)}T${pad(d.getHours())}`

/** The gas day an hour key belongs to. */
export const gasDayOfHour = (key: string) =>
  commercialDayOf(key.slice(0, 10), Number(key.slice(11, 13)))

/** 03:00 on the last Sunday of March: the clocks jump over it. */
export function isSkippedHour(key: string): boolean {
  if (key.slice(5, 7) !== '03' || key.slice(11, 13) !== '03') return false
  const day = Number(key.slice(8, 10))
  return day >= 25 && new Date(`${key.slice(0, 10)}T00:00:00Z`).getUTCDay() === 0
}

/** Gas days of the period that have already closed. */
export function expectedDays(p: GasPeriod, today: string): string[] {
  const out: string[] = []
  for (let d = p.from; d <= p.to && d < today; d = addDays(d, 1)) out.push(d)
  return out
}

/** Hours of the period up to and including `lastHour`; hours ahead are not due. */
export function expectedHours(p: GasPeriod, lastHour: string | null): string[] {
  if (!lastHour) return []
  const win = commercialHourlyRange(p.from, p.to)
  const periodEnd = periodKey(win.to, 'hourly')
  const end = periodEnd < lastHour ? periodEnd : lastHour
  const out: string[] = []
  let day = win.from.slice(0, 10)
  let hour = Number(win.from.slice(11, 13))
  for (;;) {
    const key = `${day}T${pad(hour)}`
    if (key > end) return out
    if (!isSkippedHour(key)) out.push(key)
    if (++hour === 24) {
      hour = 0
      day = addDays(day, 1)
    }
  }
}

/** One expected period: its row, or null when the archive has none. */
export interface Slot {
  key: string
  row: ArchiveRow | null
}

/** Rows laid over the expected periods, oldest first. A row nobody expected stays. */
export function buildSlots(rows: ArchiveRow[], expected: string[], kind: PeriodKind): Slot[] {
  const slots: Slot[] = rows
    .filter((row) => row.period)
    .map((row) => ({ key: periodKey(String(row.period), kind), row }))
  const present = new Set(slots.map((s) => s.key))
  for (const key of expected) if (!present.has(key)) slots.push({ key, row: null })
  return slots.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

export interface Coverage {
  /** Periods that have a row. */
  present: number
  /** Periods that have a row or should have one. */
  expected: number
  missing: number
}

export function coverage(slots: Slot[]): Coverage {
  const expected = new Set(slots.map((s) => s.key)).size
  const missing = slots.filter((s) => !s.row).length
  return { present: expected - missing, expected, missing }
}

export type ListItem =
  | { type: 'row'; key: string; row: ArchiveRow }
  /** Consecutive missing periods, as one entry. */
  | { type: 'gap'; from: string; to: string; count: number }

/** What the table shows: newest first, with each run of holes folded into one. */
export function newestFirst(slots: Slot[]): ListItem[] {
  const out: ListItem[] = []
  for (let i = slots.length - 1; i >= 0; i--) {
    const { key, row } = slots[i]
    const last = out[out.length - 1]
    if (row) out.push({ type: 'row', key, row })
    else if (last?.type === 'gap') {
      last.from = key
      last.count++
    } else out.push({ type: 'gap', from: key, to: key, count: 1 })
  }
  return out
}

/**
 * The slots from the first record to the last. Only a hole between two records
 * is lost data; before the first and after the last there is nothing to show.
 */
export function trimSlots(slots: Slot[]): Slot[] {
  let from = 0
  let to = slots.length
  while (from < to && !slots[from].row) from++
  while (to > from && !slots[to - 1].row) to--
  return from === 0 && to === slots.length ? slots : slots.slice(from, to)
}

/** Hours a record may take to arrive, from when it could first exist, before it is late. */
const USUAL_LAG_HOURS = 2

/**
 * The last record a chosen period can have by now, on time or not: up to
 * yesterday in the daily archive, up to the running hour in the hourly one.
 */
export function lastPossible(p: GasPeriod, kind: PeriodKind, today: string, now: Date): string {
  if (kind === 'daily') {
    const yesterday = addDays(today, -1)
    return p.to < yesterday ? p.to : yesterday
  }
  if (p.to >= today) return hourKey(now)
  return periodKey(commercialHourlyRange(p.from, p.to).to, 'hourly')
}

/**
 * The newest record a chosen period should have; a line without it is late. A
 * record is due once the usual lag has passed since its day or hour ended, or
 * at once when others already have it.
 *
 * `newest` is the key of the newest record known of any line, if one is.
 */
export function lastDue(
  p: GasPeriod,
  kind: PeriodKind,
  today: string,
  now: Date,
  newest: string | null,
): string {
  const before = (hours: number) => new Date(now.getTime() - hours * 36e5)
  // An hour is stamped with its start, so its record exists an hour later.
  const onTime =
    kind === 'daily'
      ? addDays(gasDayOf(before(USUAL_LAG_HOURS)), -1)
      : hourKey(before(USUAL_LAG_HOURS + 1))
  // A stamp from the future is a bad one, and must not make every line look late.
  const known = newest && newest <= (kind === 'daily' ? addDays(today, -1) : hourKey(now))
  const due = known && newest > onTime ? newest : onTime
  const last = lastPossible(p, kind, today, now)
  return due < last ? due : last
}

/** The first period of a chosen one. */
export const firstDue = (p: GasPeriod, kind: PeriodKind): string =>
  kind === 'daily' ? p.from : periodKey(commercialHourlyRange(p.from, p.to).from, 'hourly')
