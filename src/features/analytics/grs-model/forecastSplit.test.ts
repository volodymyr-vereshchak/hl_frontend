import { describe, expect, it } from 'vitest'
import { forecastAreaSpans, forecastRanges, splitByForecast, trimForecastBox } from './forecastSplit'

describe('splitByForecast', () => {
  it('leaves an all-fact curve whole', () => {
    expect(splitByForecast([1, 2, 3], [false, false, false])).toEqual({
      fact: [1, 2, 3],
      ahead: [null, null, null],
    })
  })

  it('shares the boundary day so the line is continuous', () => {
    const r = splitByForecast([1, 2, 3, 4], [false, false, true, true])
    expect(r.fact).toEqual([1, 2, null, null])
    expect(r.ahead).toEqual([null, 2, 3, 4])
  })

  it('joins a forecast run in the middle on both sides', () => {
    const r = splitByForecast([1, 2, 3, 4, 5], [false, true, true, false, false])
    expect(r.fact).toEqual([1, null, null, 4, 5])
    expect(r.ahead).toEqual([1, 2, 3, 4, null])
  })

  it('keeps nulls and tolerates a short forecast array', () => {
    const r = splitByForecast([null, 2, null], [false, true])
    expect(r.fact).toEqual([null, null, null])
    expect(r.ahead).toEqual([null, 2, null])
  })
})

describe('forecastRanges', () => {
  it('groups consecutive forecast days', () => {
    const days = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6']
    expect(forecastRanges(days, [false, true, true, false, true, true])).toEqual([
      { first: 'd2', last: 'd3' },
      { first: 'd5', last: 'd6' },
    ])
    expect(forecastRanges(days, [])).toEqual([])
  })
})

describe('forecastAreaSpans', () => {
  const days = ['d0', 'd1', 'd2', 'd3', 'd4', 'd5']

  it('anchors a run one day out on each side, to be trimmed by half a step', () => {
    expect(forecastAreaSpans(days, [false, false, true, true, false, false])).toEqual([
      { x1: 'd1', x2: 'd4', steps: 3, trimLeft: true, trimRight: true },
    ])
  })

  it('gives a single forecast day its whole slot', () => {
    const [span] = forecastAreaSpans(days, [false, false, false, true, false, false])
    expect(span).toEqual({ x1: 'd2', x2: 'd4', steps: 2, trimLeft: true, trimRight: true })
    // 2 steps of 50 px from x=100: the day sits at 150, its slot 125..175.
    expect(trimForecastBox(span, 100, 100)).toEqual({ x: 125, width: 50 })
  })

  it('stops at the chart edge without trimming there', () => {
    const [span] = forecastAreaSpans(days, [false, false, false, false, true, true])
    expect(span).toEqual({ x1: 'd3', x2: 'd5', steps: 2, trimLeft: true, trimRight: false })
    expect(trimForecastBox(span, 0, 100)).toEqual({ x: 25, width: 75 })
  })

  it('leaves a one-day chart alone', () => {
    const [span] = forecastAreaSpans(['d0'], [true])
    expect(span.steps).toBe(0)
    expect(trimForecastBox(span, 10, 0)).toEqual({ x: 10, width: 0 })
  })
})
