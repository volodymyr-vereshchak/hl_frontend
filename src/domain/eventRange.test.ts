import { expect, it } from 'vitest'
import { counterRange } from '@/features/archive/useArchiveData'
import {
  eventDateRange,
  gasDaysOfSpan,
  hoursOfDays,
  parseEventSpan,
  wholeDaysOfSpan,
} from './eventRange'

const span = (from: string, to: string) => parseEventSpan(new URLSearchParams({ from, to }))!

it.each([
  ['2026-12-14', '2026-12-14', ['2026-12-14', '2026-12-14']],
  ['2026-12-14T07', '2026-12-15T06', ['2026-12-14', '2026-12-14']],
  ['2025-10-01T07', '2026-12-16T06', ['2025-10-01', '2026-12-15']],
  ['2026-12-14T07', '2026-12-15T07', null],
  ['2026-12-14T09', '2026-12-14T09', null],
])('%s – %s is whole gas days: %j', (from, to, days) => {
  const whole = wholeDaysOfSpan(span(from, to))
  expect(whole && [whole.from, whole.to]).toEqual(days)
})

it('an hour before the contract hour belongs to the gas day before', () => {
  expect(gasDaysOfSpan(span('2026-12-15T05', '2026-12-15T07'))).toEqual({
    from: '2026-12-14',
    to: '2026-12-15',
  })
})

it('both archives list the same moments for the same period, the clock change included', () => {
  const period = { from: '2026-10-24', to: '2026-10-25' }
  const range = (s: ReturnType<typeof span>) => counterRange(s.kind, eventDateRange(s))
  expect(range(hoursOfDays(period))).toEqual(range({ ...period, kind: 'daily' }))
  expect(range(hoursOfDays(period))).toEqual({
    from: '2026-10-24T07:00:00',
    to: '2026-10-26T06:59:59',
  })
})
