/** Which hour or day a touch on the phone chart reads. */
import { describe, expect, it } from 'vitest'
import { lonePoints, slotAtTouch, thinSlots, type ThinSlot } from './chartThinning'

const PLOT_W = 280
const row = (volume: number, pressure = 5): ThinSlot => ({
  row: { period: '', volume, pressure } as never,
})
const HOLE: ThinSlot = { row: null }
/** Volume on 0..5000 and pressure on 0..10, both over 200 px, 0 at the bottom. */
const SCALE: Record<string, (v: number) => number> = {
  volume: (v) => 200 - v / 25,
  pressure: (v) => 200 - v * 20,
}

function chart(slots: ThinSlot[], keys = ['volume'], buckets = 180) {
  const { points, bucket } = thinSlots(slots, keys, buckets)
  const slotPx = PLOT_W / (slots.length - 1)
  const lines = keys.map((key) => ({ key, toPx: SCALE[key] }))
  const touch = (x: number, y: number) =>
    slotAtTouch({ slots, points, thinned: bucket > 1, x, y, slotPx, lines })
  return { points, bucket, slotPx, touch }
}

/** Fifteen months of hours with a one-hour spike, a one-hour dip and a pressure spike. */
const long = Array.from({ length: 10_944 }, (_, i) =>
  row(i === 5000 ? 5000 : i === 8000 ? 0 : 1000 + (i % 24), i === 5003 ? 10 : 5),
)

describe('a touch on a thinned line', () => {
  it('reads the spike and the dip it is on, at their own hours', () => {
    const { bucket, touch, slotPx } = chart(long)
    expect(bucket).toBeGreaterThan(1)
    expect(touch(5000, SCALE.volume(5000))).toBe(5000)
    expect(touch(8000, SCALE.volume(0))).toBe(8000)
    // A finger is not a pin.
    expect(touch(5000 - 6 / slotPx, SCALE.volume(5000) + 6)).toBe(5000)
  })

  it('reads the ordinary hours under the spike, not the spike', () => {
    const { touch } = chart(long)
    const read = touch(5000, SCALE.volume(1010))
    expect(read).not.toBe(5000)
    expect(Math.abs(read - 5000)).toBeLessThan(100)
  })

  it('lets the line that is touched decide the slot when several are on', () => {
    const { touch } = chart(long, ['volume', 'pressure'])
    expect(touch(5000, SCALE.volume(5000) + 3)).toBe(5000)
    // Both peaks stand in the same pixels, at the same height: the first wins.
    expect(touch(5001, 0)).toBe(5000)
    const low = long.map((s, i) => (i === 5000 ? row(2500, 5) : s))
    const other = chart(low, ['volume', 'pressure'])
    expect(other.touch(5001, SCALE.pressure(10))).toBe(5003)
    expect(other.touch(5001, SCALE.volume(2500))).toBe(5000)
  })

  it('draws every point as one whole slot', () => {
    const { points } = chart(long, ['volume', 'pressure'])
    for (const p of points) {
      expect(p.at).toBe(p.x)
      expect(p.volume).toBe(long[p.at].row!.volume)
      expect(p.pressure).toBe(long[p.at].row!.pressure)
    }
  })
})

describe('a touch in a hole', () => {
  it.each([
    ['a short period', 60],
    ['a thinned one', 6000],
  ])('reads the missing slot under the finger in %s', (_name, n) => {
    const slots = Array.from({ length: n }, (_, i) =>
      i >= n * 0.3 && i < n * 0.7 ? HOLE : row(1000),
    )
    const { touch } = chart(slots)
    for (const part of [0.32, 0.5, 0.68]) {
      const x = Math.round(n * part)
      expect(touch(x, SCALE.volume(1000))).toBe(x)
      expect(slots[x].row).toBeNull()
    }
  })

  it('does not let a hole too narrow to see swallow a touch', () => {
    const { touch } = chart(long.map((s, i) => (i === 3000 ? HOLE : s)))
    const read = touch(3000, SCALE.volume(1010))
    expect(read).not.toBe(3000)
    expect(Math.abs(read - 3000)).toBeLessThan(100)
  })

  it('reads a lone value when its dot is touched', () => {
    const slots = long.map((s, i) => (i > 4000 && i < 7000 ? (i === 5500 ? row(2500) : HOLE) : s))
    const { points, touch, slotPx } = chart(slots)
    expect([...lonePoints(points, 'volume')].map((i) => points[i].at)).toEqual([5500])
    expect(touch(5500 + 4 / slotPx, SCALE.volume(2500))).toBe(5500)
    expect(touch(5500 + 40, SCALE.volume(1000))).toBe(5540)
  })
})

describe('lone values', () => {
  it('are those without a neighbour on either side, a single slot included', () => {
    const at = (slots: ThinSlot[]) => [...lonePoints(chart(slots).points, 'volume')]
    expect(at([row(1)])).toEqual([0])
    expect(at([row(1), row(2), HOLE, row(3), HOLE, row(4)])).toEqual([3, 5])
    expect(at([row(1), row(2)])).toEqual([])
  })
})
