/**
 * How a table of periods is cut into pages.
 *
 * A page is a stretch of time, not a row count: a month of daily readings and
 * a month of hourly ones are the units people actually work in, and "744" on a
 * page-size button means nothing on its own. Shared by the daily/hourly
 * archives and the enterprise poll, which show the same two granularities and
 * would otherwise drift apart in what a page means.
 *
 * Event tables (sys/edit) are deliberately not here — their rows are events,
 * not periods, so they page on the server in plain row counts.
 */
export type PeriodGranularity = 'daily' | 'hourly'

export const PERIOD_PAGE_SIZES: Record<PeriodGranularity, { value: number; labelKey: string }[]> = {
  daily: [
    { value: 31, labelKey: 'pageMonth' },
    { value: 92, labelKey: 'pageQuarter' },
    { value: 366, labelKey: 'pageYear' },
  ],
  hourly: [
    { value: 24, labelKey: 'pageDay' },
    { value: 168, labelKey: 'pageWeek' },
    { value: 744, labelKey: 'pageMonth' },
  ],
}

export const DEFAULT_PERIOD_PAGE_SIZE: Record<PeriodGranularity, number> = {
  daily: 31,
  hourly: 744,
}

/**
 * Pages of the phone archives: whole stretches of the calendar, of gas days.
 *
 * The desktop table counts rows (24 = a day); the phone list shows holes as
 * rows of their own and a clock-change day has 23 or 25 hours, so a row count
 * would cut days in the wrong place. A page here is a calendar unit of gas
 * days, cut to the period: the newest page first, the first and last ones
 * possibly partial.
 */
export type PageUnit = 'day' | 'week' | 'month' | 'quarter' | 'year'

export const PAGE_UNITS: Record<PeriodGranularity, { unit: PageUnit; labelKey: string }[]> = {
  daily: [
    { unit: 'month', labelKey: 'pageMonth' },
    { unit: 'quarter', labelKey: 'pageQuarter' },
    { unit: 'year', labelKey: 'pageYear' },
  ],
  hourly: [
    { unit: 'day', labelKey: 'pageDay' },
    { unit: 'week', labelKey: 'pageWeek' },
    { unit: 'month', labelKey: 'pageMonth' },
  ],
}

export const DEFAULT_PAGE_UNIT: Record<PeriodGranularity, PageUnit> = {
  daily: 'month',
  hourly: 'day',
}

/** Gas days from `from` to `to`, both 'YYYY-MM-DD' and included. */
export interface DayPage {
  from: string
  to: string
}

const utc = (day: string) => new Date(`${day}T00:00:00Z`)
const iso = (d: Date) => d.toISOString().slice(0, 10)
const shift = (day: string, days: number) => {
  const d = utc(day)
  d.setUTCDate(d.getUTCDate() + days)
  return iso(d)
}

/** The first day of the unit that holds `day`. Weeks start on Monday. */
export function unitStart(day: string, unit: PageUnit): string {
  const d = utc(day)
  switch (unit) {
    case 'day':
      return day
    case 'week':
      return shift(day, -((d.getUTCDay() + 6) % 7))
    case 'month':
      return `${day.slice(0, 7)}-01`
    case 'quarter': {
      const m = Math.floor(d.getUTCMonth() / 3) * 3 + 1
      return `${day.slice(0, 4)}-${String(m).padStart(2, '0')}-01`
    }
    case 'year':
      return `${day.slice(0, 4)}-01-01`
  }
}

/** The pages of a period, newest first. */
export function periodPages(period: DayPage, unit: PageUnit): DayPage[] {
  const pages: DayPage[] = []
  let to = period.to
  while (to >= period.from) {
    const start = unitStart(to, unit)
    pages.push({ from: start < period.from ? period.from : start, to })
    to = shift(start, -1)
  }
  return pages
}

/**
 * The page that holds a remembered gas day, as an index into `pages` (newest
 * first). Pages are remembered by day because a new gas day renumbers them.
 * `null` is the newest page, whatever it holds by now.
 *
 * A day no longer in the period opens the page nearest to it, as when the
 * oldest day of "the last 7" drops off. Further away than the whole period is
 * long there is nothing near, and the newest opens. So it does when `rolling`
 * is off: a calendar month does not move by a day, it gives way to the next
 * one, and no page of the new month has anything to do with the old day.
 */
export function pageOfDay(pages: DayPage[], day: string | null, rolling = true): number {
  if (day == null || !pages.length || day > pages[0].to) return 0
  const found = pages.findIndex((p) => p.from <= day)
  if (found >= 0) return found
  if (!rolling) return 0
  const oldest = pages[pages.length - 1].from
  const between = (a: string, b: string) => (utc(b).getTime() - utc(a).getTime()) / 864e5
  return between(day, oldest) <= between(oldest, pages[0].to) + 1 ? pages.length - 1 : 0
}
