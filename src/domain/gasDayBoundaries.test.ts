/**
 * Gas days against the real clock of the plant (Europe/Kyiv): month and year
 * ends, the running day, both clock changes, and archives with holes, repeats
 * and rows out of order.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ArchiveRow } from '@/api/entities'
import { gasDayOf, monthPeriod, periodLength, stepPeriod } from './gasPeriod'
import {
  buildSlots,
  coverage,
  expectedDays,
  expectedHours,
  gasDayOfHour,
  hourKey,
  newestFirst,
} from './missingPeriods'

// The app's tsconfig has no node types; the tests do run on node.
declare const process: { env: Record<string, string | undefined> }

const ORIGINAL_TZ = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'Europe/Kyiv'
})
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ
  else process.env.TZ = ORIGINAL_TZ
})

const day = (d: string) => ({ from: d, to: d })
const LATE = '2027-12-31T23'
const rowsAt = (keys: string[]): ArchiveRow[] =>
  keys.map((k) => ({ period: k.length === 10 ? k : `${k}:00:00`, volume: 1 }))
const show = (rows: ArchiveRow[], expected: string[], kind: 'daily' | 'hourly') =>
  newestFirst(buildSlots(rows, expected, kind)).map((i) =>
    i.type === 'row' ? i.key : `gap ${i.from}..${i.to} x${i.count}`,
  )

it('runs on the Kyiv clock', () => {
  expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(-120)
  expect(new Date(2026, 6, 1).getTimezoneOffset()).toBe(-180)
})

describe('the gas day of a moment', () => {
  it.each([
    ['2026-12-01T00:00', '2026-11-30'],
    ['2026-12-01T06:59', '2026-11-30'],
    ['2026-12-01T07:00', '2026-12-01'],
    ['2027-01-01T06:59', '2026-12-31'],
    ['2027-01-01T07:00', '2027-01-01'],
    ['2028-03-01T06:00', '2028-02-29'],
    ['2026-03-01T06:00', '2026-02-28'],
    // Spring: 03:00 -> 04:00 on 29.03.2026. Autumn: 04:00 -> 03:00 on 25.10.2026.
    ['2026-03-29T02:59', '2026-03-28'],
    ['2026-03-29T04:00', '2026-03-28'],
    ['2026-03-29T07:00', '2026-03-29'],
    ['2026-10-25T03:30', '2026-10-24'],
    ['2026-10-25T06:59', '2026-10-24'],
    ['2026-10-25T07:00', '2026-10-25'],
  ])('%s belongs to %s', (moment, expected) => {
    expect(gasDayOf(new Date(moment))).toBe(expected)
  })

  it('gives both passes of the repeated autumn hour to the same day', () => {
    // 00:30Z is 03:30 summer time, 01:30Z is 03:30 winter time.
    for (const z of ['2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z']) {
      expect(hourKey(new Date(z))).toBe('2026-10-25T03')
      expect(gasDayOf(new Date(z))).toBe('2026-10-24')
    }
  })
})

describe('expected hours', () => {
  it('cross the end of a month and of a year', () => {
    const hours = expectedHours(day('2026-12-31'), LATE)
    expect(hours).toHaveLength(24)
    expect(hours[0]).toBe('2026-12-31T07')
    expect(hours[23]).toBe('2027-01-01T06')
    expect(new Set(hours.map(gasDayOfHour))).toEqual(new Set(['2026-12-31']))
  })

  it('are 23 for the spring day and 24 around it', () => {
    const count = (d: string) => expectedHours(day(d), LATE).length
    expect([count('2026-03-27'), count('2026-03-28'), count('2026-03-29')]).toEqual([24, 23, 24])
    // 2027: the last Sunday of March is the 28th.
    expect([count('2027-03-27'), count('2027-03-28')]).toEqual([23, 24])
  })

  it('report no hole on a complete spring day', () => {
    const keys = expectedHours(day('2026-03-28'), LATE)
    const slots = buildSlots(rowsAt(keys), keys, 'hourly')
    expect(coverage(slots)).toEqual({ present: 23, expected: 23, missing: 0 })
  })

  it('name each wall-clock hour of the 25-hour day once, stored once or twice', () => {
    const keys = expectedHours(day('2026-10-24'), LATE)
    expect(keys).toHaveLength(24)
    expect(keys.filter((k) => k === '2026-10-25T03')).toHaveLength(1)
    // The archive may hold both passes of 03:00 under the same stamp.
    const twice = [...rowsAt(keys), ...rowsAt(['2026-10-25T03'])]
    const slots = buildSlots(twice, keys, 'hourly')
    expect(slots).toHaveLength(25)
    expect(coverage(slots).missing).toBe(0)
  })
})

describe('holes', () => {
  const keys = expectedHours(day('2026-12-15'), '2026-12-16T13')

  it('are found at the start and at the end of a period', () => {
    const shown = show(rowsAt(keys.slice(2, 21)), keys, 'hourly')
    expect(shown[0]).toBe('gap 2026-12-16T04..2026-12-16T06 x3')
    expect(shown.at(-1)).toBe('gap 2026-12-15T07..2026-12-15T08 x2')
  })

  it('run to the newest hour of the branch for a line that stopped', () => {
    const due = expectedHours({ from: '2026-12-15', to: '2026-12-16' }, '2026-12-16T13')
    expect(show(rowsAt(['2026-12-15T07', '2026-12-15T08']), due, 'hourly')).toEqual([
      'gap 2026-12-15T09..2026-12-16T13 x29',
      '2026-12-15T08',
      '2026-12-15T07',
    ])
  })

  it('do not depend on the order of rows or on repeats', () => {
    const half = keys.filter((_, i) => i % 3)
    const shuffled = [...half].reverse()
    shuffled.push(shuffled[4], shuffled[0])
    const slots = buildSlots(rowsAt(shuffled), keys, 'hourly')
    expect(coverage(slots)).toEqual({ present: 16, expected: 24, missing: 8 })
    const shown = newestFirst(slots).map((i) => (i.type === 'row' ? i.key : i.to))
    expect(shown).toEqual([...shown].sort().reverse())
  })

  it('are found among days, with the running day left out', () => {
    const due = expectedDays({ from: '2026-11-29', to: '2026-12-04' }, '2026-12-04')
    const rows = rowsAt(['2026-12-02', '2026-11-30']).map((r) => ({
      ...r,
      period: `${r.period}T00:00:00`,
    }))
    expect(show(rows, due, 'daily')).toEqual([
      'gap 2026-12-03..2026-12-03 x1',
      '2026-12-02',
      'gap 2026-12-01..2026-12-01 x1',
      '2026-11-30',
      'gap 2026-11-29..2026-11-29 x1',
    ])
  })
})

describe('periods over the clock changes', () => {
  it('keep their length and their months', () => {
    expect(periodLength({ from: '2026-03-01', to: '2026-03-31' })).toBe(31)
    expect(periodLength({ from: '2026-10-01', to: '2026-10-31' })).toBe(31)
    expect(stepPeriod(day('2026-03-28'), 1, 'hourly', '2026-12-16')).toEqual(day('2026-03-29'))
    expect(stepPeriod(day('2026-10-26'), -1, 'hourly', '2026-12-16')).toEqual(day('2026-10-25'))
    expect(monthPeriod('2026-10-25', '2026-12-16')).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
    })
  })
})
