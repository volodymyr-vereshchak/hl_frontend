import { describe, expect, it } from 'vitest'
import { pageOfDay, periodPages } from './periodPaging'

const week = periodPages({ from: '2026-12-10', to: '2026-12-16' }, 'day')

describe('pageOfDay', () => {
  it('finds the page by its day, whatever its number has become', () => {
    expect(pageOfDay(week, '2026-12-14')).toBe(2)
    const next = periodPages({ from: '2026-12-10', to: '2026-12-17' }, 'day')
    expect(pageOfDay(next, '2026-12-14')).toBe(3)
    const months = periodPages({ from: '2026-10-05', to: '2026-12-16' }, 'month')
    expect(pageOfDay(months, '2026-11-30')).toBe(1)
  })

  it('is the newest page for no day, a later day, or no pages', () => {
    expect(pageOfDay(week, null)).toBe(0)
    expect(pageOfDay(week, '2026-12-20')).toBe(0)
    expect(pageOfDay([], '2026-12-14')).toBe(0)
  })

  it('is the nearest page for a day just dropped, the newest for one far away', () => {
    expect(pageOfDay(week, '2026-12-09')).toBe(6)
    expect(pageOfDay(week, '2026-12-03')).toBe(6)
    expect(pageOfDay(week, '2026-12-02')).toBe(0)
    // A new month two days old; the page was in the middle of the last one.
    const january = periodPages({ from: '2027-01-01', to: '2027-01-02' }, 'day')
    expect(pageOfDay(january, '2026-12-12')).toBe(0)
  })

  it('is the newest page once a calendar month has gone by, however near the day', () => {
    for (const to of ['2027-01-01', '2027-01-02', '2027-01-20']) {
      const january = periodPages({ from: '2027-01-01', to }, 'day')
      expect(pageOfDay(january, '2026-12-30', false)).toBe(0)
      expect(pageOfDay(january, '2026-12-31', false)).toBe(0)
    }
    expect(pageOfDay(week, '2026-12-14', false)).toBe(2)
  })
})
