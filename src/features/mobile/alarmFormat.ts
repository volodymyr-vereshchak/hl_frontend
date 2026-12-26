/** Times and durations of the alarm screens. Times are plant wall clock text: no `Date` moves them. */
import type { AlarmName, AlarmSpan } from '@/api/notify'
import type { Language } from '@/locales'
import { fill } from '@/lib/text'
import { dayMonth, fullDay } from './format'

type T = (key: string) => string

export const hourMinute = (stamp: string) => stamp.slice(11, 16)
const dayOf = (stamp: string) => stamp.slice(0, 10)
export const shortMoment = (stamp: string) => `${dayMonth(stamp)} ${hourMinute(stamp)}`

const hourBefore = (stamp: string) =>
  new Date(Date.parse(`${stamp.slice(0, 13)}:00:00Z`) - 36e5).toISOString().slice(0, 13)

/** On the hour, a data time is the end of an archive hour, not an event. */
const endsHour = (stamp: string) => stamp.slice(14, 19) === '00:00'

/**
 * The archive hour ('YYYY-MM-DDTHH') that data up to `stamp` end with. The
 * archives name an hour by its beginning: up to 14:00 means the hour 13:00.
 */
export const lastHourOf = (stamp: string) =>
  endsHour(stamp) ? hourBefore(stamp) : stamp.slice(0, 13)

/**
 * A data time, as the whole hour the data end with: «25.12.2026 13:00–14:00».
 * The other screens show such an hour as 13:00, the notification as 14:00;
 * written out, it agrees with both.
 */
export function dataTime(stamp: string): string {
  if (!endsHour(stamp)) return `${fullDay(stamp)} ${hourMinute(stamp)}`
  const hour = hourBefore(stamp)
  return `${fullDay(hour)} ${hour.slice(11, 13)}:00–${hourMinute(stamp)}`
}

/** 'HH:MM', with the date when it is not the day of `ref`. */
export const momentNear = (stamp: string, ref: string) =>
  dayOf(stamp) === dayOf(ref) ? hourMinute(stamp) : shortMoment(stamp)

/** What the summary covers, in words. */
export function spanText(span: AlarmSpan, t: T): string {
  const { as_of, update, period_from: from, period_to: to } = span
  if (!as_of || !from || !to) return ''
  const days = `${shortMoment(from)} – ${shortMoment(to)}`
  if (span.period !== 'last' || !update) return days
  const time = momentNear(update.at, as_of)
  // Only events came, without a single whole hour.
  if (from === to) return fill(t('mUpdateEvents'), { time })
  const sameDay = dayOf(from) === dayOf(to) && dayOf(from) === dayOf(as_of)
  const hours = sameDay ? `${hourMinute(from)}–${hourMinute(to)}` : days
  return fill(t('mUpdateSpan'), { hours, time })
}

/** Two units at most: «14 с», «19 хв 35 с», «4 год 13 хв», «1 дн 18 год». */
export function durationText(seconds: number | null, t: T): string {
  if (seconds == null) return '—'
  const s = Math.max(0, Math.round(seconds))
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  const d = Math.floor(h / 24)
  const two = (a: number, unitA: string, b: number, unitB: string) =>
    `${a} ${t(unitA)}${b ? ` ${b} ${t(unitB)}` : ''}`
  if (s < 60) return `${s} ${t('mSecondsShort')}`
  if (m < 60) return two(m, 'mMinutesShort', s % 60, 'mSecondsShort')
  if (h < 24) return two(h, 'mHoursShort', m % 60, 'mMinutesShort')
  return two(d, 'mDaysShort', h % 24, 'mHoursShort')
}

export const alarmName = (a: AlarmName, language: Language) =>
  language === 'uk' ? a.name_uk : a.name_ru
