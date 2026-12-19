/**
 * Old and desktop links opened on a phone, with the values people actually
 * paste: odd line ids, half a period, encodings, and dates at the edges.
 */
import { describe, expect, it } from 'vitest'
import { phoneEntryPath } from './uiVersion'

const open = (url: string) => {
  const { pathname, search } = new URL(url, 'http://x')
  const target = phoneEntryPath(pathname, search, true, null)
  if (!target) return null
  const to = new URL(target, 'http://x')
  return { path: to.pathname, ...Object.fromEntries(to.searchParams) }
}
const daily = (qs: string) => open(`/archive/daily?${qs}`)

describe('the line', () => {
  it.each(['-1', '1.5', '1e3', ' 12', '12 ', '0x1f', '1234567890', '', '%00'])(
    'drops lineId=%j',
    (id) => {
      expect(daily(`lineId=${encodeURIComponent(id)}`)).toEqual({ path: '/m/archive/daily' })
    },
  )

  it('takes the first of two', () => {
    expect(daily('lineId=4&lineId=5')).toEqual({ path: '/m/archive/daily', line: '4' })
  })

  it('cannot carry anything else into the address', () => {
    expect(daily('lineId=4%26period%3Dmonth')).toEqual({ path: '/m/archive/daily' })
    expect(daily('fromDate=2026-12-01%26line%3D9&toDate=2026-12-02')).toEqual({
      path: '/m/archive/daily',
    })
  })
})

describe('the period', () => {
  it('is dropped when only one end is given', () => {
    expect(daily('fromDate=2026-12-01')).toEqual({ path: '/m/archive/daily' })
    expect(open('/?archiveType=hourly&toDate=2026-12-02&lineId=3')).toEqual({
      path: '/m/archive/hourly',
      line: '3',
    })
  })

  it.each([
    '2026-02-29',
    '2026-04-31',
    '2026-13-01',
    '26-12-01',
    '2026-12-1',
    '2026-12-01T24:00:00',
  ])('is dropped for %s', (bad) => {
    expect(daily(`fromDate=${bad}&toDate=2026-12-02`)).toEqual({ path: '/m/archive/daily' })
  })

  it('takes a leap day, and the year turn', () => {
    expect(daily('fromDate=2028-02-29&toDate=2028-03-01')).toMatchObject({
      from: '2028-02-29',
      to: '2028-03-01',
    })
    expect(open('/?archiveType=daily&fromDate=2026-12-31&toDate=2027-01-01')).toMatchObject({
      from: '2026-12-31',
      to: '2027-01-01',
    })
  })

  it('reads + and %20 as the space before a time', () => {
    for (const sep of ['+', '%20', 'T'])
      expect(
        open(`/archive/hourly?fromDate=2026-12-01${sep}07:00:00&toDate=2026-12-02${sep}06:00:00`),
      ).toMatchObject({ from: '2026-12-01', to: '2026-12-01' })
  })

  it('places the hours around 07:00 in their gas days', () => {
    const hourly = (from: string, to: string) =>
      open(`/archive/hourly?fromDate=${from}&toDate=${to}`)
    // 06:00 is still the previous gas day, 07:00 already the next one.
    expect(hourly('2026-12-02+06:00:00', '2026-12-02+07:00:00')).toMatchObject({
      from: '2026-12-01',
      to: '2026-12-02',
    })
    expect(hourly('2026-12-01+00:00:00', '2026-12-01+05:00:00')).toMatchObject({
      from: '2026-11-30',
      to: '2026-11-30',
    })
  })

  it('reads an old one-day hourly link of the same date as that day', () => {
    expect(open('/?archiveType=hourly&fromDate=2026-12-03&toDate=2026-12-03')).toMatchObject({
      from: '2026-12-03',
      to: '2026-12-03',
    })
  })

  it('reads an old hourly link given the wrong way round', () => {
    expect(open('/?archiveType=hourly&fromDate=2026-12-04&toDate=2026-12-03')).toMatchObject({
      from: '2026-12-03',
      to: '2026-12-03',
    })
  })

  it('keeps a hourly link over the spring clock change', () => {
    expect(
      open('/archive/hourly?fromDate=2026-03-28+07:00:00&toDate=2026-03-29+06:00:00'),
    ).toMatchObject({ from: '2026-03-28', to: '2026-03-28' })
  })
})

describe('the screen', () => {
  it.each([
    ['/?archiveType=', '/m/overview'],
    ['/?archiveType=DAILY', null],
    ['/archive/daily/extra', null],
    ['/archive/', null],
    ['/overview/x', null],
    ['/Overview', null],
  ])('%s -> %s', (url, path) => {
    expect(open(url)?.path ?? null).toBe(path)
  })
})
