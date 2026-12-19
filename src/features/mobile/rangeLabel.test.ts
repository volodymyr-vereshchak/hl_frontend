import { describe, expect, it } from 'vitest'
import { dayIn, rangeLabel, spansYears } from './format'

describe('rangeLabel', () => {
  it.each([
    ['same year', '2026-02-01', '2026-04-30', '01.02 – 30.04.2026', '01.02 – 30.04'],
    ['different years', '2025-02-01', '2026-04-30', '01.02.25 – 30.04.26', '01.02.25 – 30.04.26'],
    ['the year turn', '2026-12-25', '2027-01-05', '25.12.26 – 05.01.27', '25.12.26 – 05.01.27'],
    ['a single day', '2026-12-16', '2026-12-16', '16.12.2026', '16.12'],
    ['a whole month', '2026-11-01', '2026-11-30', '01.11 – 30.11.2026', '01.11 – 30.11'],
  ])('%s', (_name, from, to, withYear, short) => {
    expect(rangeLabel({ from, to }, 'end')).toBe(withYear)
    expect(rangeLabel({ from, to }, 'none')).toBe(short)
  })

  it('takes another separator', () => {
    expect(rangeLabel({ from: '2025-12-30', to: '2026-01-02' }, 'none', '–')).toBe('30.12.25–02.01.26')
  })
})

describe('a day inside a range', () => {
  it('carries its year only when the range crosses New Year', () => {
    const turn = { from: '2026-12-25', to: '2027-01-05' }
    expect(spansYears(turn)).toBe(true)
    expect(dayIn('2027-01-02', turn)).toBe('02.01.27')
    expect(dayIn('2026-12-10', { from: '2026-12-01', to: '2026-12-31' })).toBe('10.12')
  })
})
