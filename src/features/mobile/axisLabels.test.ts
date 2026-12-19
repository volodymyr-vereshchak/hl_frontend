import { describe, expect, it } from 'vitest'
import { axisLabels } from './axisLabels'

const labels = (values: number[], thousands?: string) => {
  const points = values.map((v, i) => ({ x: i, at: i, v }))
  const axis = axisLabels(points, ['v'], { thousands, minWidth: 36 })!
  return { ...axis, texts: axis.ticks.map((v) => axis.text(v).replace(/\s/g, ' ')) }
}

describe('axis labels', () => {
  it.each([
    ['one day', [185_764]],
    ['a nearly flat line', [185_764.31, 185_764.9]],
    ['a flat line in millions', [12_345_678, 12_345_679]],
    ['thousands half a thousand apart', [185_100, 186_900]],
    ['around ten thousand', [9_998, 10_002]],
    ['a flat pressure', [3.2001, 3.2004]],
    ['zero only', [0]],
    ['below zero', [-5, 5000]],
  ])('all differ on %s', (_name, values) => {
    for (const thousands of ['к', undefined]) {
      const { texts } = labels(values, thousands)
      expect(texts.length).toBeGreaterThan(1)
      expect(new Set(texts).size).toBe(texts.length)
    }
  })

  it('stay short where that is enough, and get room where it is not', () => {
    const wide = labels([0, 180_000], 'к')
    expect(wide.texts).toContain('180к')
    expect(wide.width).toBe(36)
    const day = labels([185_764], 'к')
    expect(day.texts).toContain('185 764')
    expect(day.width).toBeGreaterThan(42)
  })

  it('are left to the chart when there is nothing to show', () => {
    expect(axisLabels([{ x: 0, at: 0, v: null }], ['v'], { minWidth: 36 })).toBeNull()
  })
})
