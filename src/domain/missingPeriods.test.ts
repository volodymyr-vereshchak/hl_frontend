import { describe, expect, it } from 'vitest'
import type { ArchiveRow } from '@/api/entities'
import {
  buildSlots,
  coverage,
  expectedDays,
  expectedHours,
  gasDayOfHour,
  isSkippedHour,
  newestFirst,
} from './missingPeriods'

const row = (period: string): ArchiveRow => ({ period, volume: 1 })
const day = (d: string) => ({ from: d, to: d })

describe('expectedDays', () => {
  it('lists closed gas days only', () => {
    expect(expectedDays({ from: '2026-12-14', to: '2026-12-16' }, '2026-12-16')).toEqual([
      '2026-12-14',
      '2026-12-15',
    ])
    expect(expectedDays(day('2026-12-16'), '2026-12-16')).toEqual([])
  })
})

describe('expectedHours', () => {
  it('covers a whole gas day, 07 to 06', () => {
    const hours = expectedHours(day('2026-12-15'), '2026-12-16T13')
    expect(hours).toHaveLength(24)
    expect(hours[0]).toBe('2026-12-15T07')
    expect(hours[23]).toBe('2026-12-16T06')
  })

  it('does not expect hours ahead of the data', () => {
    expect(expectedHours(day('2026-12-16'), '2026-12-16T09')).toEqual([
      '2026-12-16T07',
      '2026-12-16T08',
      '2026-12-16T09',
    ])
    expect(expectedHours(day('2026-12-16'), '2026-12-16T06')).toEqual([])
    expect(expectedHours(day('2026-12-16'), null)).toEqual([])
  })

  it('skips the hour that the spring clock change removes', () => {
    // 29.03.2026 is the last Sunday of March; its 03:00 is in the gas day 28.03.
    const hours = expectedHours(day('2026-03-28'), '2026-12-16T13')
    expect(hours).toHaveLength(23)
    expect(hours).not.toContain('2026-03-29T03')
    expect(isSkippedHour('2026-03-22T03')).toBe(false)
    expect(isSkippedHour('2026-03-29T02')).toBe(false)
    expect(isSkippedHour('2026-10-25T03')).toBe(false)
  })
})

describe('buildSlots and coverage', () => {
  it('marks absent periods and keeps a row nobody expected', () => {
    const slots = buildSlots(
      [row('2026-12-16'), row('2026-12-14')],
      ['2026-12-14', '2026-12-15'],
      'daily',
    )
    expect(slots.map((s) => [s.key, !!s.row])).toEqual([
      ['2026-12-14', true],
      ['2026-12-15', false],
      ['2026-12-16', true],
    ])
    expect(coverage(slots)).toEqual({ present: 2, expected: 3, missing: 1 })
  })

  it('counts a repeated hour once', () => {
    const slots = buildSlots(
      [row('2026-12-15T07:00:00'), row('2026-12-15T07:00:00')],
      ['2026-12-15T07', '2026-12-15T08'],
      'hourly',
    )
    expect(slots).toHaveLength(3)
    expect(coverage(slots)).toEqual({ present: 1, expected: 2, missing: 1 })
  })
})

describe('newestFirst', () => {
  it('folds consecutive holes and leaves separate ones apart', () => {
    const expected = expectedHours(day('2026-12-15'), '2026-12-15T13')
    const rows = ['07', '11', '13'].map((h) => row(`2026-12-15T${h}:00:00`))
    expect(
      newestFirst(buildSlots(rows, expected, 'hourly')).map((i) =>
        i.type === 'row' ? i.key.slice(-2) : `${i.from.slice(-2)}-${i.to.slice(-2)}:${i.count}`,
      ),
    ).toEqual(['13', '12-12:1', '11', '08-10:3', '07'])
  })
})

describe('gasDayOfHour', () => {
  it('puts the night hours into the previous day', () => {
    expect(gasDayOfHour('2026-12-16T06')).toBe('2026-12-15')
    expect(gasDayOfHour('2026-12-16T07')).toBe('2026-12-16')
  })
})
