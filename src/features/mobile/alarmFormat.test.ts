import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AlarmSpan } from '@/api/notify'
import { getTranslation } from '@/locales'
import { fill, plural } from '@/lib/text'
import { dataTime, durationText, lastHourOf, momentNear, spanText } from './alarmFormat'

const t = (key: string) => getTranslation('uk', key)

describe('durations', () => {
  it.each([
    [0, '0 с'],
    [14, '14 с'],
    [60, '1 хв'],
    [1175, '19 хв 35 с'],
    [3600, '1 год'],
    [15_180, '4 год 13 хв'],
    [151_200, '1 дн 18 год'],
    [86_400, '1 дн'],
    [null, '—'],
  ])('%s s is %s', (seconds, text) => expect(durationText(seconds, t)).toBe(text))
})

describe('the data time', () => {
  it('names the whole last hour, by the date the archives give it', () => {
    expect(dataTime('2026-12-25T14:00:00')).toBe('25.12.2026 13:00–14:00')
    expect(dataTime('2027-01-01T00:00:00')).toBe('31.12.2026 23:00–00:00')
    expect(lastHourOf('2027-01-01T00:00:00')).toBe('2026-12-31T23')
  })
  it('is a moment when it comes from an event', () => {
    expect(dataTime('2026-12-25T14:25:10')).toBe('25.12.2026 14:25')
    expect(lastHourOf('2026-12-25T14:25:10')).toBe('2026-12-25T14')
  })
})

describe('the span in words', () => {
  const span = (p: Partial<AlarmSpan>): AlarmSpan => ({
    period: 'last',
    scope: 'mine',
    as_of: '2026-12-25T14:00:00',
    window_from: '2026-12-22T14:00:00',
    period_from: '2026-12-25T13:00:00',
    period_to: '2026-12-25T14:00:00',
    update: { at: '2026-12-25T14:18:00', hours_from: '', hours_to: '' },
    ...p,
  })
  it('gives the hours and the time of the update', () => {
    expect(spanText(span({}), t)).toBe(
      'Записи за 13:00–14:00, отримані о 14:18, і все, що триває',
    )
  })
  it('gives the dates where the hours are of two days', () => {
    expect(spanText(span({ period_from: '2026-12-24T22:00:00' }), t)).toContain(
      'Записи за 24.12 22:00 – 25.12 14:00, отримані о 14:18',
    )
  })
  it('names no hours when only events came', () => {
    expect(spanText(span({ period_from: '2026-12-25T14:00:00' }), t)).toBe(
      'Нові події, отримані о 14:18, і все, що триває',
    )
  })
  it('is two moments for the longer periods, and nothing without data', () => {
    expect(spanText(span({ period: '3d', period_from: '2026-12-22T14:00:00' }), t)).toBe(
      '22.12 14:00 – 25.12 14:00',
    )
    expect(spanText(span({ as_of: null }), t)).toBe('')
  })
})

describe('the edges of units', () => {
  it.each([
    [59, '59 с'],
    [61, '1 хв 1 с'],
    [3599, '59 хв 59 с'],
    // Two units at most: the seconds are dropped, never rounded up.
    [3659, '1 год'],
    [86_399, '23 год 59 хв'],
    [89_999, '1 дн'],
    [90_000, '1 дн 1 год'],
    [259_200, '3 дн'],
    [-5, '0 с'],
  ])('%s s is %s', (seconds, text) => expect(durationText(seconds, t)).toBe(text))

  it('are the Russian ones in Russian', () => {
    expect(durationText(15_180, (key) => getTranslation('ru', key))).toBe('4 ч 13 мин')
  })
})

describe('around midnight and the nights the clocks change', () => {
  afterEach(() => void vi.unstubAllEnvs())
  // Of the phone: the times are the plant's and must not follow it.
  it.each([
    ['Europe/Kyiv', -120],
    ['UTC', 0],
    ['America/New_York', 300],
    ['Asia/Tokyo', -540],
  ])('in %s', (tz, offset) => {
    vi.stubEnv('TZ', tz)
    expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(offset)
    // Summer time begins: 03:00 is skipped, the hour stamped 02:00 ends at "03:00".
    expect(dataTime('2026-03-29T03:00:00')).toBe('29.03.2026 02:00–03:00')
    expect(lastHourOf('2026-03-29T03:00:00')).toBe('2026-03-29T02')
    expect(dataTime('2026-03-29T05:00:00')).toBe('29.03.2026 04:00–05:00')
    // It ends: 03:00 comes twice.
    expect(dataTime('2026-10-25T04:00:00')).toBe('25.10.2026 03:00–04:00')
    expect(lastHourOf('2026-10-25T04:00:00')).toBe('2026-10-25T03')
    expect(lastHourOf('2026-10-25T03:40:00')).toBe('2026-10-25T03')
    expect(dataTime('2028-03-01T00:00:00')).toBe('29.02.2028 23:00–00:00')
    expect(lastHourOf('2026-12-25T00:00:01')).toBe('2026-12-25T00')
  })

  it('a moment has its date when it is of another day', () => {
    expect(momentNear('2026-12-25T00:00:00', '2026-12-25T14:00:00')).toBe('00:00')
    expect(momentNear('2026-12-24T23:59:59', '2026-12-25T00:00:00')).toBe('24.12 23:59')
  })

  it('an update that came after midnight says its date', () => {
    const update = { at: '2026-12-26T00:18:00', hours_from: '', hours_to: '' }
    const text = spanText(
      {
        period: 'last',
        scope: 'mine',
        as_of: '2026-12-25T23:00:00',
        window_from: '2026-12-22T23:00:00',
        period_from: '2026-12-25T22:00:00',
        period_to: '2026-12-25T23:00:00',
        update,
      },
      t,
    )
    expect(text).toContain('22:00–23:00, отримані о 26.12 00:18')
  })
})

describe('numbers in words', () => {
  it.each([
    [1, 'На 1 лінії', '1 раз', '1 вид аварій'],
    [2, 'На 2 лініях', '2 рази', '2 види аварій'],
    [5, 'На 5 лініях', '5 разів', '5 видів аварій'],
    [11, 'На 11 лініях', '11 разів', '11 видів аварій'],
    [14, 'На 14 лініях', '14 разів', '14 видів аварій'],
    [21, 'На 21 лінії', '21 раз', '21 вид аварій'],
    [112, 'На 112 лініях', '112 разів', '112 видів аварій'],
    [0, 'На 0 лініях', '0 разів', '0 видів аварій'],
  ])('%i', (n, lines, times, types) => {
    expect(fill(plural(n, t('mOnLines')), { n })).toBe(lines)
    expect(`${n} ${plural(n, t('mTimes'))}`).toBe(times)
    expect(`${n} ${plural(n, t('mAlarmTypes'))}`).toBe(types)
  })
})
