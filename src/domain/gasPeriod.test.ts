import { describe, expect, it } from 'vitest'
import {
  asChoice,
  carriedChoice,
  defaultPeriod,
  gasDayOf,
  isMonthPeriod,
  monthPeriod,
  parseChoice,
  parsePeriod,
  resolvePeriod,
  periodLength,
  periodPresets,
  stepPeriod,
} from './gasPeriod'

const TODAY = '2026-12-16'
const p = (from: string, to: string) => ({ from, to })

describe('gasDayOf', () => {
  it('keeps the hours before the contract hour in the previous day', () => {
    expect(gasDayOf(new Date(2026, 11, 16, 6, 59))).toBe('2026-12-15')
    expect(gasDayOf(new Date(2026, 11, 16, 7, 0))).toBe('2026-12-16')
    expect(gasDayOf(new Date(2027, 0, 1, 3, 0))).toBe('2026-12-31')
  })
})

describe('months', () => {
  it('cuts the current month at today', () => {
    expect(monthPeriod(TODAY, TODAY)).toEqual(p('2026-12-01', TODAY))
    expect(monthPeriod('2028-02-10', '2028-06-01')).toEqual(p('2028-02-01', '2028-02-29'))
    expect(monthPeriod('2026-01-31', TODAY)).toEqual(p('2026-01-01', '2026-01-31'))
  })

  it('tells a month from a range of the same length', () => {
    expect(isMonthPeriod(p('2026-11-01', '2026-11-30'), TODAY)).toBe(true)
    expect(isMonthPeriod(p('2026-12-01', TODAY), TODAY)).toBe(true)
    expect(isMonthPeriod(p('2026-12-01', '2026-12-10'), TODAY)).toBe(false)
    expect(isMonthPeriod(p('2026-10-15', '2026-11-14'), TODAY)).toBe(false)
  })
})

describe('stepPeriod', () => {
  it('steps a month by months', () => {
    const november = stepPeriod(p('2026-12-01', TODAY), -1, 'daily', TODAY)
    expect(november).toEqual(p('2026-11-01', '2026-11-30'))
    expect(stepPeriod(november, 1, 'daily', TODAY)).toEqual(p('2026-12-01', TODAY))
    expect(stepPeriod(p('2026-01-01', '2026-01-31'), -1, 'daily', TODAY)).toEqual(
      p('2025-12-01', '2025-12-31'),
    )
  })

  it('steps any other period by its length', () => {
    expect(stepPeriod(p('2026-12-09', '2026-12-15'), -1, 'daily', TODAY)).toEqual(
      p('2026-12-02', '2026-12-08'),
    )
    expect(stepPeriod(p(TODAY, TODAY), -1, 'hourly', TODAY)).toEqual(p('2026-12-15', '2026-12-15'))
  })

  // The archives share their period, so a month steps by months in both.
  it('steps a month of hours by months, as the daily archive does', () => {
    expect(stepPeriod(p('2026-11-01', '2026-11-30'), -1, 'hourly', TODAY)).toEqual(
      p('2026-10-01', '2026-10-31'),
    )
  })

  it('stops at today and keeps the length', () => {
    const next = stepPeriod(p('2026-12-08', '2026-12-14'), 1, 'daily', TODAY)
    expect(next).toEqual(p('2026-12-10', TODAY))
    expect(periodLength(next)).toBe(7)
  })
})

describe('presets and defaults', () => {
  it('opens the month and the current gas day', () => {
    expect(defaultPeriod('daily', TODAY)).toEqual(p('2026-12-01', TODAY))
    expect(defaultPeriod('hourly', TODAY)).toEqual(p(TODAY, TODAY))
  })

  it('counts N days right', () => {
    const presets = [...periodPresets('daily', TODAY), ...periodPresets('hourly', TODAY)]
    const counted = presets.filter((x) => x.days)
    expect(counted).toHaveLength(4)
    for (const preset of counted) expect(periodLength(preset)).toBe(preset.days)
  })
})

describe('parsePeriod', () => {
  it('refuses what is not a period', () => {
    expect(parsePeriod(null, '2026-12-01', TODAY)).toBeNull()
    expect(parsePeriod('2026-02-31', '2026-03-01', TODAY)).toBeNull()
    expect(parsePeriod('2026-13-01', '2026-13-02', TODAY)).toBeNull()
    expect(parsePeriod('2027-01-01', '2027-01-02', TODAY)).toBeNull()
  })

  it('reorders and cuts at today', () => {
    expect(parsePeriod('2026-12-31', '2026-12-10', TODAY)).toEqual(p('2026-12-10', TODAY))
  })
})

describe('moving between the archives', () => {
  const none = { daily: null, hourly: null }
  const months = p('2025-02-01', '2026-04-30')

  it('takes the whole daily period into the hourly archive, however long', () => {
    const periods = { daily: months, hourly: p('2026-12-05', '2026-12-05') }
    expect(carriedChoice('hourly', periods, 'daily', TODAY)).toEqual(months)
  })

  it('takes hours back to the daily archive only when they are more than one day', () => {
    const daily = p('2026-11-01', '2026-11-30')
    const week = p('2026-12-08', '2026-12-14')
    expect(carriedChoice('daily', { daily, hourly: week }, 'hourly', TODAY)).toEqual(week)
    expect(carriedChoice('daily', { daily, hourly: p('2026-12-05', '2026-12-05') }, 'hourly', TODAY)).toEqual(daily)
    // A preset of one day is one day too.
    expect(carriedChoice('daily', { daily, hourly: { preset: 'day' } }, 'hourly', TODAY)).toEqual(daily)
    expect(carriedChoice('daily', { daily: null, hourly: { preset: 'last-day' } }, 'hourly', TODAY)).toEqual({
      preset: 'month',
    })
  })

  it('keeps a preset a preset, in either archive', () => {
    expect(carriedChoice('hourly', { daily: { preset: 'month' }, hourly: null }, 'daily', TODAY)).toEqual({
      preset: 'month',
    })
    expect(carriedChoice('daily', { daily: null, hourly: { preset: 'days-7' } }, 'hourly', TODAY)).toEqual({
      preset: 'days-7',
    })
    expect(resolvePeriod({ preset: 'month' }, 'hourly', TODAY)).toEqual(p('2026-12-01', TODAY))
    expect(resolvePeriod({ preset: 'days-7' }, 'daily', TODAY)).toEqual(p('2026-12-10', TODAY))
    expect(parseChoice(new URLSearchParams('period=last-month'), 'hourly', TODAY)).toEqual({
      preset: 'last-month',
    })
  })

  it('hands over only the period set last', () => {
    const periods = { daily: months, hourly: p('2026-11-01', '2026-11-30') }
    expect(carriedChoice('hourly', periods, 'hourly', TODAY)).toEqual(p('2026-11-01', '2026-11-30'))
    expect(carriedChoice('hourly', none, null, TODAY)).toEqual({ preset: 'day' })
  })

  it('calls the current month by its preset in the hourly archive too', () => {
    expect(asChoice(p('2026-12-01', TODAY), 'hourly', TODAY)).toEqual({ preset: 'month' })
    expect(asChoice(p(TODAY, TODAY), 'hourly', TODAY)).toEqual({ preset: 'day' })
  })
})
