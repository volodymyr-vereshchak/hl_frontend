/**
 * What a phone does with the links people already have. `uiVersion.test.ts`
 * covers the device detection; this is about nothing getting lost on the way.
 */
import { expect, it } from 'vitest'
import { phoneEntryPath } from './uiVersion'

const open = (url: string) => {
  const { pathname, search } = new URL(url, 'http://x')
  const target = phoneEntryPath(pathname, search, true, null)
  if (!target) return null
  const to = new URL(target, 'http://x')
  return { path: to.pathname, ...Object.fromEntries(to.searchParams) }
}

it('keeps line and period of a legacy daily link', () => {
  expect(open('/?archiveType=daily&fromDate=2026-11-01&toDate=2026-11-30&lineId=12')).toEqual({
    path: '/m/archive/daily',
    line: '12',
    from: '2026-11-01',
    to: '2026-11-30',
  })
})

it('opens the gas day of a legacy hourly link, not today', () => {
  // Built by DataTable.jsx of the old frontend: the hours of one gas day, from
  // 07:00 of fromDate to 06:00 of toDate.
  expect(
    open(
      '/?archiveType=hourly&fromDate=2026-12-03&toDate=2026-12-04&lineId=12&dateFilterEnabled=true',
    ),
  ).toMatchObject({ path: '/m/archive/hourly', line: '12', from: '2026-12-03' })
})

it('keeps the line of the address the desktop turns a legacy link into', () => {
  // RootRedirect makes /archive/daily?lineId=12 out of /?archiveType=daily&lineId=12.
  expect(open('/archive/daily?lineId=12')).toMatchObject({ path: '/m/archive/daily', line: '12' })
})

it('maps a desktop drill-down link over a year end to its gas day', () => {
  const qs = new URLSearchParams({
    fromDate: '2026-12-31 07:00:00',
    toDate: '2027-01-01 06:00:00',
    filter: '1',
  })
  expect(open(`/archive/hourly?${qs}`)).toEqual({
    path: '/m/archive/hourly',
    from: '2026-12-31',
    to: '2026-12-31',
  })
})

it('moves a phone off addresses with a trailing slash, as the router accepts them', () => {
  expect(open('/overview/')?.path).toBe('/m/overview')
  expect(open('/archive/daily/')?.path).toBe('/m/archive/daily')
})
