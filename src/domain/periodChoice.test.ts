/** Periods in the phone address: a preset by name, dates, or nothing usable. */
import { describe, expect, it } from 'vitest'
import { parseChoice, resolvePeriod } from './gasPeriod'

const choice = (qs: string, kind: 'daily' | 'hourly', today = '2026-12-16') =>
  resolvePeriod(parseChoice(new URLSearchParams(qs), kind, today), kind, today)

describe('parseChoice', () => {
  // The archives share their period: a preset of one is a preset of the other.
  it('takes a preset of the other archive, and ignores an unknown one', () => {
    expect(choice('period=month', 'hourly')).toEqual({ from: '2026-12-01', to: '2026-12-16' })
    expect(choice('period=day', 'daily')).toEqual({ from: '2026-12-16', to: '2026-12-16' })
    expect(choice('period=MONTH', 'daily')).toEqual({ from: '2026-12-01', to: '2026-12-16' })
    expect(choice('period=__proto__', 'daily')).toEqual({ from: '2026-12-01', to: '2026-12-16' })
  })

  it('falls back to the dates when the preset name is unknown', () => {
    expect(choice('period=x&from=2026-12-03&to=2026-12-05', 'daily')).toEqual({
      from: '2026-12-03',
      to: '2026-12-05',
    })
  })

  it('lets a preset win over dates that disagree with it', () => {
    expect(choice('period=last-month&from=2026-12-03&to=2026-12-05', 'daily')).toEqual({
      from: '2026-11-01',
      to: '2026-11-30',
    })
  })

  it('resolves presets on the first gas day of a year', () => {
    expect(choice('period=last-month', 'daily', '2027-01-01')).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    })
    expect(choice('period=last-day', 'hourly', '2027-01-01')).toEqual({
      from: '2026-12-31',
      to: '2026-12-31',
    })
    expect(choice('period=last-7', 'daily', '2027-01-01')).toEqual({
      from: '2026-12-25',
      to: '2026-12-31',
    })
  })

  it('takes dates only up to today', () => {
    expect(choice('from=2026-12-10&to=2027-05-01', 'daily')).toEqual({
      from: '2026-12-10',
      to: '2026-12-16',
    })
    expect(choice('from=2027-01-02&to=2027-01-05', 'hourly')).toEqual({
      from: '2026-12-16',
      to: '2026-12-16',
    })
  })
})
