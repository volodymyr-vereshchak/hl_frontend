/**
 * Periods of whole gas days, as the mobile archives use them.
 *
 * Both ends are included and are 'YYYY-MM-DD' gas days, so a period is the
 * same thing for the daily and the hourly archive. All arithmetic is on date
 * strings: no time zone and no DST can shift a day.
 */
import { addDays, commercialDayOf } from './commercialDay'

export interface GasPeriod {
  from: string
  to: string
}

export type PeriodKind = 'daily' | 'hourly'

/** Quick choices that are counted from the current gas day. */
export type PresetId =
  | 'month'
  | 'last-month'
  | 'last-7'
  | 'last-30'
  | 'day'
  | 'last-day'
  | 'days-3'
  | 'days-7'

/**
 * What the reader chose: fixed dates, or a preset. A preset is kept by name and
 * turned into dates when shown — an app resumed on another day would otherwise
 * call yesterday «Поточна доба».
 */
export type PeriodChoice = GasPeriod | { preset: PresetId }

const pad = (n: number) => String(n).padStart(2, '0')

/** 'YYYY-MM-DD' of a local moment. */
export const localDate = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** The gas day a moment belongs to: at 05:00 on the 16th it is still the 15th. */
export const gasDayOf = (d: Date) => commercialDayOf(localDate(d), d.getHours())

const earlier = (a: string, b: string) => (a < b ? a : b)

/** Length of a period in gas days. */
export const periodLength = (p: GasPeriod) =>
  Math.round((Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / 864e5) + 1

const firstOfMonth = (day: string) => `${day.slice(0, 7)}-01`
const lastOfMonth = (day: string) => addDays(firstOfMonth(addDays(firstOfMonth(day), 31)), -1)

/** The calendar month of `day`, cut at today. */
export function monthPeriod(day: string, today: string): GasPeriod {
  return { from: firstOfMonth(day), to: earlier(lastOfMonth(day), today) }
}

/** A whole calendar month, or the current one up to today. */
export function isMonthPeriod(p: GasPeriod, today: string): boolean {
  return (
    p.from === firstOfMonth(p.from) &&
    p.from.slice(0, 7) === p.to.slice(0, 7) &&
    (p.to === lastOfMonth(p.from) || p.to === today)
  )
}

export function defaultPeriod(kind: PeriodKind, today: string): GasPeriod {
  return kind === 'daily' ? monthPeriod(today, today) : { from: today, to: today }
}

/**
 * The period one step back or forward: a month steps by months, anything else
 * by its own length. Never runs past today. The same in both archives, which
 * share their periods.
 */
export function stepPeriod(
  p: GasPeriod,
  dir: -1 | 1,
  _kind: PeriodKind,
  today: string,
): GasPeriod {
  if (isMonthPeriod(p, today)) {
    const day = dir < 0 ? addDays(p.from, -1) : addDays(lastOfMonth(p.from), 1)
    return day > today ? p : monthPeriod(day, today)
  }
  const n = periodLength(p)
  const to = earlier(addDays(p.to, dir * n), today)
  return { from: addDays(to, 1 - n), to }
}

export interface PeriodPreset extends GasPeriod {
  id: PresetId
  labelKey: string
  /** For the labels that carry a number of days. */
  days?: number
}

/**
 * Quick choices. The daily ones of N days end yesterday, because today's row
 * does not exist until the gas day closes; the hourly ones include today.
 */
export function periodPresets(kind: PeriodKind, today: string): PeriodPreset[] {
  const yesterday = addDays(today, -1)
  if (kind === 'hourly') {
    return [
      { id: 'day', labelKey: 'mCurrentDay', from: today, to: today },
      { id: 'last-day', labelKey: 'mPreviousDay', from: yesterday, to: yesterday },
      { id: 'days-3', labelKey: 'mLastDaysFew', days: 3, from: addDays(today, -2), to: today },
      { id: 'days-7', labelKey: 'mLastDays', days: 7, from: addDays(today, -6), to: today },
    ]
  }
  return [
    { id: 'month', labelKey: 'mCurrentMonth', ...monthPeriod(today, today) },
    {
      id: 'last-month',
      labelKey: 'mPreviousMonth',
      ...monthPeriod(addDays(firstOfMonth(today), -1), today),
    },
    { id: 'last-7', labelKey: 'mLastDays', days: 7, from: addDays(today, -7), to: yesterday },
    { id: 'last-30', labelKey: 'mLastDays', days: 30, from: addDays(today, -30), to: yesterday },
  ]
}

export const samePeriod = (a: GasPeriod, b: GasPeriod) => a.from === b.from && a.to === b.to

export const defaultChoice = (kind: PeriodKind): PeriodChoice => ({
  preset: kind === 'daily' ? 'month' : 'day',
})

/**
 * A preset of either archive. The archives share their period, so «Поточний
 * місяць» chosen in the daily one is still a preset after the switch to hours.
 */
const findPreset = (id: string | null, kind: PeriodKind, today: string) =>
  periodPresets(kind, today).find((p) => p.id === id) ??
  periodPresets(kind === 'daily' ? 'hourly' : 'daily', today).find((p) => p.id === id)

/** The dates of a choice on the given gas day. */
export function resolvePeriod(choice: PeriodChoice, kind: PeriodKind, today: string): GasPeriod {
  if (!('preset' in choice)) return choice
  const found = findPreset(choice.preset, kind, today)
  return found ? { from: found.from, to: found.to } : defaultPeriod(kind, today)
}

/**
 * A period that was worked out, by an arrow or by changing archives: landing
 * on the default one means "current", anything else is fixed.
 */
export function asChoice(p: GasPeriod, kind: PeriodKind, today: string): PeriodChoice {
  if (samePeriod(p, defaultPeriod(kind, today))) return defaultChoice(kind)
  // The current month, reached by arrows in the hourly archive, follows the
  // calendar just as it does in the daily one.
  if (samePeriod(p, monthPeriod(today, today))) return { preset: 'month' }
  return p
}

/** The choice of a URL; one that names nothing usable is the default. */
export function parseChoice(
  params: URLSearchParams,
  kind: PeriodKind,
  today: string,
): PeriodChoice {
  const preset = findPreset(params.get('period'), kind, today)
  if (preset) return { preset: preset.id }
  return parsePeriod(params.get('from'), params.get('to'), today) ?? defaultChoice(kind)
}

/** A real calendar date: '2026-02-31' is not one. */
const isDay = (v: string | null): v is string =>
  !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && addDays(v, 0) === v

/** The period of a URL, or null when it has none that can be used. */
export function parsePeriod(
  from: string | null,
  to: string | null,
  today: string,
): GasPeriod | null {
  if (!isDay(from) || !isDay(to)) return null
  const [a, b] = from <= to ? [from, to] : [to, from]
  return a > today ? null : { from: a, to: earlier(b, today) }
}

/**
 * The period an archive opens with from the other archive's tab. One period
 * for both: daily → hourly takes the whole of it, however long. Hourly → daily
 * takes it only if it is more than one gas day — the hours of a single day say
 * nothing about which days are wanted, so the daily archive keeps its own.
 * A preset stays a preset. `last` is the archive whose period was set last:
 * only that one has anything to hand over.
 */
export function carriedChoice(
  target: PeriodKind,
  periods: Record<PeriodKind, PeriodChoice | null>,
  last: PeriodKind | null,
  today: string,
): PeriodChoice {
  const own = periods[target] ?? defaultChoice(target)
  const other: PeriodKind = target === 'daily' ? 'hourly' : 'daily'
  const source = periods[other]
  if (!source || last !== other) return own
  if (target === 'daily') {
    const p = resolvePeriod(source, 'hourly', today)
    if (p.from === p.to) return own
  }
  return source
}
