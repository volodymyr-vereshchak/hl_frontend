import { describe, expect, it } from 'vitest'
import { counterRange } from './useArchiveData'

const range = (fromDate: string, toDate: string) => ({ fromDate, toDate })

describe('counterRange', () => {
  it('covers one gas day to its last second, daily and hourly alike', () => {
    const day = { from: '2026-12-15T07:00:00', to: '2026-12-16T06:59:59' }
    expect(counterRange('hourly', range('2026-12-15', '2026-12-15'))).toEqual(day)
    expect(counterRange('daily', range('2026-12-15', '2026-12-15'))).toEqual(day)
  })

  it('covers several days over the end of a month', () => {
    expect(counterRange('daily', range('2026-11-29', '2026-11-30'))).toEqual({
      from: '2026-11-29T07:00:00',
      to: '2026-12-01T06:59:59',
    })
  })

  it('covers the whole last hour of an explicit hourly range', () => {
    expect(counterRange('hourly', range('2026-12-15 09:00:00', '2026-12-15 12:00:00'))).toEqual({
      from: '2026-12-15T09:00:00',
      to: '2026-12-15T12:59:59',
    })
  })

  it('counts whole gas days for daily rows even when the range carries times', () => {
    expect(counterRange('daily', range('2026-12-15 09:00:00', '2026-12-16 06:00:00'))).toEqual({
      from: '2026-12-15T07:00:00',
      to: '2026-12-17T06:59:59',
    })
  })
})
