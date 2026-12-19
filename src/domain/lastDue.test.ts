/** When a missing last record becomes late. Today is the gas day 16.12.2026. */
import { expect, it } from 'vitest'
import { lastDue, lastPossible } from './missingPeriods'

const TODAY = '2026-12-16'
const at = (h: number, m = 0) => new Date(2026, 11, 16, h, m)
const MONTH = { from: '2026-12-01', to: TODAY }
const YESTERDAY = { from: '2026-12-15', to: '2026-12-15' }
const RUNNING = { from: TODAY, to: TODAY }

it.each([
  ['daily', MONTH, at(7, 30), '2026-12-14'],
  ['daily', MONTH, at(8, 59), '2026-12-14'],
  ['daily', MONTH, at(9), '2026-12-15'],
  ['daily', { from: '2026-12-01', to: '2026-12-10' }, at(7, 30), '2026-12-10'],
  // The hour 06:00 ends at 07:00, so it is late from 09:00.
  ['hourly', YESTERDAY, at(7, 30), '2026-12-16T04'],
  ['hourly', YESTERDAY, at(8, 59), '2026-12-16T05'],
  ['hourly', YESTERDAY, at(9), '2026-12-16T06'],
  ['hourly', YESTERDAY, at(15), '2026-12-16T06'],
  ['hourly', RUNNING, at(13, 30), '2026-12-16T10'],
] as const)('%s %o at %s is due up to %s', (kind, period, now, due) => {
  expect(lastDue(period, kind, TODAY, now, null)).toBe(due)
})

it('what others already have is due at once, but not a stamp from the future', () => {
  const now = at(7, 30)
  expect(lastDue(MONTH, 'daily', TODAY, now, '2026-12-15')).toBe('2026-12-15')
  expect(lastDue(MONTH, 'daily', TODAY, now, '2027-01-05')).toBe('2026-12-14')
  expect(lastDue(YESTERDAY, 'hourly', TODAY, now, '2026-12-16T06')).toBe('2026-12-16T06')
  expect(lastDue(YESTERDAY, 'hourly', TODAY, now, '2026-12-16T07')).toBe('2026-12-16T06')
  expect(lastDue(YESTERDAY, 'hourly', TODAY, now, '2027-01-05T06')).toBe('2026-12-16T04')
})

it('the last possible record is yesterday, the end of a closed day, or the running hour', () => {
  expect(lastPossible(MONTH, 'daily', TODAY, at(7, 30))).toBe('2026-12-15')
  expect(lastPossible(YESTERDAY, 'hourly', TODAY, at(7, 30))).toBe('2026-12-16T06')
  expect(lastPossible(RUNNING, 'hourly', TODAY, at(13, 30))).toBe('2026-12-16T13')
})
