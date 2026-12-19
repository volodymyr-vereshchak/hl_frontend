/** Thinning against the full data: extremes, order and holes. */
import { describe, expect, it } from 'vitest'
import { nearestPoint, thinSlots, type ThinSlot } from './chartThinning'

const KEYS = ['volume', 'pressure']
const slot = (volume: unknown, pressure: number | null = 5): ThinSlot => ({
  row: { period: '', volume, pressure } as never,
})
const HOLE: ThinSlot = { row: null }

/** Deterministic noise, so a failure can be repeated. */
function series(n: number): ThinSlot[] {
  let seed = 7
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  return Array.from({ length: n }, (_, i) =>
    i % 701 > 690 ? HOLE : slot(next() * 1000 - 100, 5 + next()),
  )
}

describe('thinned points', () => {
  it.each([61, 720, 8760, 10_920])('keep the extremes of every series over %i slots', (n) => {
    const slots = series(n)
    const { points } = thinSlots(slots, KEYS, 180)
    // A low and a high for each of the two series per bucket; holes add a few.
    expect(points.length).toBeLessThan(4 * 180 + 8 * Math.ceil(n / 701))
    // Every point is one real slot, with all the values of that slot.
    for (const p of points)
      for (const k of KEYS) expect(p[k]).toBe(slots[p.at].row ? Number(slots[p.at].row![k]) : null)
    for (const k of KEYS) {
      const full = slots.flatMap((x) => (x.row ? [Number(x.row[k])] : []))
      const drawn = points.flatMap((p) => (p[k] == null ? [] : [p[k]!]))
      expect(Math.max(...drawn)).toBe(Math.max(...full))
      expect(Math.min(...drawn)).toBe(Math.min(...full))
      const real = new Set(full)
      expect(drawn.every((v) => real.has(v))).toBe(true)
    }
  })

  it('run in time order and break at every hole, even one slot long', () => {
    const slots = Array.from({ length: 400 }, (_, i) => (i % 50 === 25 ? HOLE : slot(i)))
    const { points, bucket } = thinSlots(slots, ['volume'], 20)
    expect(bucket).toBe(20)
    for (let i = 1; i < points.length; i++) expect(points[i].x).toBeGreaterThan(points[i - 1].x)
    expect(points.filter((p) => p.volume === null).map((p) => p.x)).toEqual(
      Array.from({ length: 8 }, (_, i) => i * 50 + 25),
    )
  })

  it('survive no data, only holes, zeroes and text numbers', () => {
    expect(thinSlots([], KEYS, 100).points).toEqual([])
    expect(thinSlots([HOLE, HOLE], KEYS, 1).points).toEqual([
      { x: 0, at: 0, volume: null, pressure: null },
    ])
    const { points } = thinSlots([slot(0), slot('1.5'), slot('')], ['volume'], 10)
    expect(points.map((p) => p.volume)).toEqual([0, 1.5, null])
    expect(nearestPoint([], 3)).toBeNull()
  })
})
