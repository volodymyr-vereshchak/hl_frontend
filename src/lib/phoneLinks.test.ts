import { describe, expect, it } from 'vitest'
import { mobilePathFor } from './uiVersion'

const go = (url: string) => {
  const { pathname, search } = new URL(url, 'http://x')
  return mobilePathFor(pathname, search)
}

describe('old links on a phone', () => {
  it('read an old hourly link as the gas day it was made for', () => {
    expect(go('/?archiveType=hourly&fromDate=2026-12-31&toDate=2027-01-01&lineId=3')).toBe(
      '/m/archive/hourly?line=3&from=2026-12-31&to=2026-12-31',
    )
    // Several days: the second date is the day after the last one.
    expect(go('/?archiveType=hourly&fromDate=2026-12-01&toDate=2026-12-04')).toBe(
      '/m/archive/hourly?from=2026-12-01&to=2026-12-03',
    )
  })

  it('take the days of an old daily link as they are', () => {
    expect(go('/?archiveType=daily&fromDate=2026-12-01&toDate=2026-12-04')).toBe(
      '/m/archive/daily?from=2026-12-01&to=2026-12-04',
    )
  })

  it('keep the line of a desktop address, with a trailing slash too', () => {
    expect(go('/archive/hourly/?lineId=12')).toBe('/m/archive/hourly?line=12')
    expect(go('/overview//')).toBe('/m/overview')
  })

  it('drop what is not valid and keep the rest', () => {
    expect(go('/?archiveType=daily&lineId=12x&fromDate=2026-02-31&toDate=2026-03-01')).toBe(
      '/m/archive/daily',
    )
    expect(go('/archive/daily?lineId=5&fromDate=2026-12-01&toDate=yesterday')).toBe(
      '/m/archive/daily?line=5',
    )
    expect(go('/archive/hourly?fromDate=2026-12-01 25:00:00&toDate=2026-12-02 06:00:00')).toBe(
      '/m/archive/hourly',
    )
    expect(go('/?archiveType=sys&lineId=5')).toBeNull()
  })

  it('put dates given the wrong way round in order', () => {
    expect(go('/?archiveType=daily&fromDate=2026-12-04&toDate=2026-12-01')).toBe(
      '/m/archive/daily?from=2026-12-01&to=2026-12-04',
    )
  })
})
