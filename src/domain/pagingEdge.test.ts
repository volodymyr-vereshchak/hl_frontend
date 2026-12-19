/** Every period of an archive is on exactly one page, whatever the page size. */
import { describe, expect, it } from 'vitest'
import { addDays } from './commercialDay'
import { expectedDays, expectedHours, gasDayOfHour } from './missingPeriods'
import { PAGE_UNITS, periodPages, unitStart, type PageUnit } from './periodPaging'

const PERIODS = [
  ['fifteen months over a New Year', '2025-02-01', '2026-04-30'],
  ['partial months at both ends', '2025-12-17', '2026-03-29'],
  ['a leap February', '2028-02-10', '2028-03-02'],
  ['both clock changes of 2026', '2026-03-20', '2026-11-02'],
  ['one day', '2026-12-16', '2026-12-16'],
  ['two days over a Monday', '2026-12-13', '2026-12-14'],
] as const
const UNITS: PageUnit[] = ['day', 'week', 'month', 'quarter', 'year']

describe.each(PERIODS)('%s', (_name, from, to) => {
  it.each(UNITS)('is cut by %s without an overlap or a gap', (unit) => {
    const pages = periodPages({ from, to }, unit)
    expect(pages[0].to).toBe(to)
    expect(pages.at(-1)!.from).toBe(from)
    pages.forEach((page, i) => {
      expect(page.from <= page.to).toBe(true)
      // One calendar unit per page, and the older page ends the day before.
      expect(unitStart(page.from, unit)).toBe(unitStart(page.to, unit))
      if (i > 0) expect(addDays(page.to, 1)).toBe(pages[i - 1].from)
    })
  })

  it('has every hour and every day on exactly one page', () => {
    const period = { from, to }
    const days = expectedDays(period, addDays(to, 1))
    const hours = expectedHours(period, `${addDays(to, 1)}T06`)
    expect(hours.length).toBeGreaterThan(0)
    for (const { unit } of [...PAGE_UNITS.daily, ...PAGE_UNITS.hourly]) {
      const pages = periodPages(period, unit)
      const on = (day: string) => pages.filter((x) => day >= x.from && day <= x.to).length
      expect(days.filter((d) => on(d) !== 1)).toEqual([])
      expect(hours.filter((h) => on(gasDayOfHour(h)) !== 1)).toEqual([])
    }
  })
})
