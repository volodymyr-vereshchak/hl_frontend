import dayjs from 'dayjs'

/** Joins class names, dropping the falsy ones. */
export const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(' ')

/** A number with a fixed count of decimals; a dash for an absent value. */
export function nf(v: unknown, digits = 2): string {
  if (v == null || v === '') return '—'
  const n = Number(v)
  if (!isFinite(n)) return '—'
  return n.toLocaleString('uk-UA', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

/** Volumes of the overview: whole from 1 000 up, at most one decimal below. */
export function volumeText(v: number | null | undefined): string {
  if (v == null || !isFinite(v)) return '—'
  return v.toLocaleString('uk-UA', { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 1 })
}

/** 'YYYY-MM-DD…' → 'DD.MM'. String work only, so no time zone can move it. */
export const dayMonth = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`
export const fullDay = (day: string) => `${dayMonth(day)}.${day.slice(0, 4)}`
/** 'DD.MM.YY': the year of a date among dates of two years, where it only tells them apart. */
export const yearDay = (day: string) => `${dayMonth(day)}.${day.slice(2, 4)}`

/** Gas days from `from` to `to`, both 'YYYY-MM-DD'. */
interface DayRange {
  from: string
  to: string
}

/** A range of days that crosses New Year: no date in it may drop its year. */
export const spansYears = (p: DayRange) => p.from.slice(0, 4) !== p.to.slice(0, 4)

/** A day inside a range: 'DD.MM', with the year when the range has more than one. */
export const dayIn = (day: string, p: DayRange) => (spansYears(p) ? yearDay(day) : dayMonth(day))

/**
 * A range of days as text. `year: 'end'` names the year once, at the end
 * («01.12 – 16.12.2026»); `'none'` leaves it out where the context gives it
 * («01.12–16.12» under the month). Either way a range over two years names
 * both, in two digits — «01.02 – 30.04.2026» would read as one year, and
 * «01.02.25 – 30.04.26» fits a phone's line.
 */
export function rangeLabel(p: DayRange, year: 'end' | 'none', sep = ' – '): string {
  if (spansYears(p)) return `${yearDay(p.from)}${sep}${yearDay(p.to)}`
  const end = year === 'end' ? fullDay : dayMonth
  return p.from === p.to ? end(p.from) : `${dayMonth(p.from)}${sep}${end(p.to)}`
}

/** 'YYYY-MM-DDTHH…' → 'HH:00'. */
export const hourText = (key: string) => `${key.slice(11, 13)}:00`
/** An hour as 'HH:00'. */
export const clock = (hour: number) => `${String((hour + 24) % 24).padStart(2, '0')}:00`

/** Two-letter weekday, in the language dayjs is set to. */
export const weekday = (day: string) => dayjs(day.slice(0, 10)).format('dd')

export function monthTitle(day: string): string {
  const text = dayjs(day).format('MMMM YYYY')
  return text.charAt(0).toUpperCase() + text.slice(1)
}
