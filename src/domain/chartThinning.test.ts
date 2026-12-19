import { describe, expect, it } from 'vitest'
import { nearestPoint, thinSlots, type ThinSlot } from './chartThinning'

const slot = (volume: number | null): ThinSlot => ({
  row: volume == null ? null : ({ period: '', volume } as never),
})

describe('thinSlots', () => {
  it('leaves a short period as it is, one point per slot', () => {
    const { points, bucket } = thinSlots([slot(1), slot(2), slot(3)], ['volume'], 100)
    expect(bucket).toBe(1)
    expect(points.map((p) => [p.x, p.volume])).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ])
  })

  it('keeps the peak and the dip of every bucket, in the order they happened', () => {
    const values = [5, 5, 99, 5, 5, 5, -7, 5, 5, 5]
    const { points, bucket } = thinSlots(values.map(slot), ['volume'], 2)
    expect(bucket).toBe(5)
    // Bucket 0..4: max 99 at 2, min 5 first at 0 → 5 then 99.
    // Bucket 5..9: min -7 at 6, max 5 first at 5 → 5 then -7.
    expect(points.map((p) => p.volume)).toEqual([5, 99, 5, -7])
    expect(Math.max(...points.map((p) => p.volume ?? 0))).toBe(99)
    expect(Math.min(...points.map((p) => p.volume ?? 0))).toBe(-7)
  })

  it('never draws a line across a hole, and no bucket swallows one', () => {
    const values = [1, 2, 3, 4, null, null, 7, 8, 9, 10]
    const { points } = thinSlots(values.map(slot), ['volume'], 2)
    const hole = points.findIndex((p) => p.volume === null)
    expect(hole).toBeGreaterThan(0)
    // Everything before the hole is from before it, everything after from after.
    expect(points.slice(0, hole).every((p) => p.x < 4)).toBe(true)
    expect(points.slice(hole + 1).every((p) => p.x > 5)).toBe(true)
    expect(points[hole].x).toBe(4)
  })

  it('points at a real slot to read, never at a made-up average', () => {
    const values = Array.from({ length: 1000 }, (_, i) => (i % 97 === 0 ? 500 : i % 10))
    const { points } = thinSlots(values.map(slot), ['volume'], 50)
    for (const p of points) expect(values[p.at]).not.toBeNull()
    expect(points.length).toBeLessThanOrEqual(2 * 50 + 2)
    expect(nearestPoint(points, 485)?.x).toBeGreaterThanOrEqual(470)
  })

  it('handles a series with no values in a bucket as a break of that series only', () => {
    const slots = [1, 2, 3, 4, 5, 6].map((v) => ({
      row: { period: '', volume: v, pressure: v > 3 ? null : v } as never,
    }))
    const { points } = thinSlots(slots, ['volume', 'pressure'], 2)
    expect(points.map((p) => p.volume)).toEqual([1, 3, 4, 6])
    expect(points.map((p) => p.pressure)).toEqual([1, 3, null, null])
  })
})
