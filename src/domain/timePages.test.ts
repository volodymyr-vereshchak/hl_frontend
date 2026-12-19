import { describe, expect, it } from 'vitest'
import { expectedHours, gasDayOfHour } from './missingPeriods'
import { periodPages, unitStart } from './periodPaging'

const p = (from: string, to: string) => ({ from, to })

describe('pages of a period', () => {
  it('are calendar months, newest first, cut to the period at both ends', () => {
    expect(periodPages(p('2025-11-20', '2026-02-10'), 'month')).toEqual([
      p('2026-02-01', '2026-02-10'),
      p('2026-01-01', '2026-01-31'),
      p('2025-12-01', '2025-12-31'),
      p('2025-11-20', '2025-11-30'),
    ])
  })

  it('are one page when the period fits in one', () => {
    expect(periodPages(p('2026-12-01', '2026-12-16'), 'month')).toEqual([p('2026-12-01', '2026-12-16')])
    expect(periodPages(p('2026-12-16', '2026-12-16'), 'day')).toEqual([p('2026-12-16', '2026-12-16')])
  })

  it('have weeks from Monday, quarters and years by the calendar', () => {
    // 16.12.2026 is a Wednesday.
    expect(unitStart('2026-12-16', 'week')).toBe('2026-12-14')
    expect(unitStart('2026-12-13', 'week')).toBe('2026-12-07')
    expect(unitStart('2026-08-31', 'quarter')).toBe('2026-07-01')
    expect(periodPages(p('2026-12-05', '2026-12-16'), 'week')).toEqual([
      p('2026-12-14', '2026-12-16'),
      p('2026-12-07', '2026-12-13'),
      p('2026-12-05', '2026-12-06'),
    ])
    expect(periodPages(p('2025-02-01', '2026-04-30'), 'year')).toEqual([
      p('2026-01-01', '2026-04-30'),
      p('2025-02-01', '2025-12-31'),
    ])
    expect(periodPages(p('2025-02-01', '2026-04-30'), 'quarter')).toHaveLength(6)
  })

  it('of days count gas days, so the turn of the year is no boundary of its own', () => {
    const pages = periodPages(p('2026-12-30', '2027-01-02'), 'day')
    expect(pages.map((x) => x.from)).toEqual(['2027-01-02', '2027-01-01', '2026-12-31', '2026-12-30'])
  })
})

describe('a page of hours', () => {
  // The hours of a gas day run 07:00 → 06:00; on the clock-change days there
  // are 23 or 25 of them, and all of them belong to the one page.
  it.each([
    ['the spring gas day', '2026-03-28', 23],
    ['the autumn gas day (the repeated hour is one slot)', '2026-10-24', 24],
    ['an ordinary day', '2026-12-15', 24],
  ])('holds all the hours of %s', (_name, day, count) => {
    const hours = expectedHours(p(day, day), `${day.slice(0, 8)}${String(Number(day.slice(8)) + 1).padStart(2, '0')}T06`)
    expect(hours).toHaveLength(count)
    expect(new Set(hours.map(gasDayOfHour))).toEqual(new Set([day]))
    const [page] = periodPages(p(day, day), 'day')
    expect(hours.every((h) => gasDayOfHour(h) >= page.from && gasDayOfHour(h) <= page.to)).toBe(true)
  })

  it('starts at 07:00: the hours before belong to the page of the day before', () => {
    expect(gasDayOfHour('2026-12-16T06')).toBe('2026-12-15')
    expect(gasDayOfHour('2026-12-16T07')).toBe('2026-12-16')
  })
})
