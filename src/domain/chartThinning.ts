/**
 * Points of a chart over a long period, thinned for drawing only.
 *
 * Fifteen months of hours are eleven thousand points on a phone a few hundred
 * pixels wide. Of each stretch of `bucket` slots only the extremes are drawn:
 * for every series the slot of its minimum and of its maximum, each in its own
 * place, so a peak or a dip narrower than a pixel still shows. Every drawn
 * point is a whole real slot — all its values are from that one hour or day —
 * so whatever is seen on the line can also be read. A missing slot is never
 * folded into a bucket: the data is cut at every hole first, and each hole
 * leaves a point with no values, which breaks the line there.
 *
 * `x` is the slot's place in the period (slots are evenly spaced in time).
 */
import type { ArchiveRow } from '@/api/entities'

export interface ChartPoint {
  x: number
  /** The slot this point is, the same number as `x`. */
  at: number
  [series: string]: number | null
}

export interface ThinSlot {
  row: ArchiveRow | null
}

const valueOf = (row: ArchiveRow | null, key: string): number | null => {
  const v = row?.[key]
  if (v == null || v === '') return null
  const n = Number(v)
  return isFinite(n) ? n : null
}

function slotPoint(slots: ThinSlot[], i: number, keys: string[]): ChartPoint {
  const p: ChartPoint = { x: i, at: i }
  for (const k of keys) p[k] = valueOf(slots[i].row, k)
  return p
}

/** The slots [from, to) worth drawing: every series at its min and its max. */
function bucketPoints(slots: ThinSlot[], from: number, to: number, keys: string[]): ChartPoint[] {
  const kept = new Set<number>()
  for (const k of keys) {
    let lo = -1
    let hi = -1
    let min = Infinity
    let max = -Infinity
    let empty = -1
    for (let i = from; i < to; i++) {
      const v = valueOf(slots[i].row, k)
      if (v == null) {
        if (empty < 0) empty = i
        continue
      }
      if (v < min) [min, lo] = [v, i]
      if (v > max) [max, hi] = [v, i]
    }
    if (lo >= 0) kept.add(lo).add(hi)
    // A row without this one value breaks its line, as a missing row does.
    if (lo >= 0 && empty >= 0) kept.add(empty)
  }
  // Rows with none of the values still have to break the lines.
  if (!kept.size) kept.add(from)
  return [...kept].sort((a, b) => a - b).map((i) => slotPoint(slots, i, keys))
}

/** Points to draw for `slots`: a few per bucket and series, plus one per hole. */
export function thinSlots(
  slots: ThinSlot[],
  keys: string[],
  maxBuckets: number,
): { points: ChartPoint[]; bucket: number } {
  const n = slots.length
  const bucket = Math.max(1, Math.ceil(n / Math.max(1, maxBuckets)))
  const points: ChartPoint[] = []
  let i = 0
  while (i < n) {
    if (!slots[i].row) {
      // One empty point per hole: enough to break every line there.
      const p: ChartPoint = { x: i, at: i }
      for (const k of keys) p[k] = null
      points.push(p)
      while (i < n && !slots[i].row) i++
      continue
    }
    let end = i
    while (end < n && slots[end].row) end++
    for (let b = i; b < end; b += bucket) {
      const to = Math.min(b + bucket, end)
      if (to - b <= 2) for (let j = b; j < to; j++) points.push(slotPoint(slots, j, keys))
      else points.push(...bucketPoints(slots, b, to, keys))
    }
    i = end
  }
  return { points, bucket }
}

/** The point whose slot is nearest to `x`. */
export function nearestPoint(points: ChartPoint[], x: number): ChartPoint | null {
  let best: ChartPoint | null = null
  for (const p of points) if (!best || Math.abs(p.x - x) < Math.abs(best.x - x)) best = p
  return best
}

/** A touch this near to a drawn point means that point. */
const TIP_PX = 12
/** The same for a lone dot inside a hole: less, as the hole is read there too. */
const DOT_PX = 8
/** Otherwise the points this near to the finger sideways are the ones under it. */
const COLUMN_PX = 2
/** A hole drawn narrower than this cannot be seen, let alone aimed at. */
const VISIBLE_HOLE_PX = 2

/**
 * The slot a touch reads, as an index into `slots`.
 *
 * - Inside a hole wide enough to see: the missing slot under the finger, or
 *   the lone value whose dot is touched.
 * - On a thinned line: the drawn point touched, else the one nearest in height
 *   among those right under the finger. All the series shown compete, so the
 *   line that is touched decides the slot: a peak reads the hour of the peak,
 *   the dip beside it the hour of the dip. The reading then shows every series
 *   at that one slot. Of equally near points the series listed first wins.
 * - Otherwise: the slot under the finger.
 */
export function slotAtTouch({
  slots,
  points,
  thinned,
  x,
  y,
  slotPx,
  lines,
}: {
  slots: ThinSlot[]
  points: ChartPoint[]
  thinned: boolean
  /** The finger: its place in the period, in slots, and its height in pixels. */
  x: number
  y: number
  /** Width of one slot in pixels. */
  slotPx: number
  /** The series shown, each with its axis: a value to a height in pixels. */
  lines: { key: string; toPx: (value: number) => number | undefined }[]
}): number {
  const under = Math.min(slots.length - 1, Math.max(0, Math.round(x)))
  let inHole = false
  if (!slots[under]?.row) {
    let from = under
    let to = under
    while (from > 0 && !slots[from - 1].row) from--
    while (to < slots.length - 1 && !slots[to + 1].row) to++
    inHole = !thinned || (to - from + 1) * slotPx >= VISIBLE_HOLE_PX
  }
  if (!inHole && !thinned) return under

  const reach = inHole ? DOT_PX : TIP_PX
  let touched = -1
  let nearest = reach
  let below = -1
  let height = Infinity
  for (const { key, toPx } of lines) {
    const lone = inHole ? lonePoints(points, key) : null
    points.forEach((p, i) => {
      const dx = Math.abs(p.x - x) * slotPx
      const v = p[key]
      if (dx > reach || v == null || (lone && !lone.has(i))) return
      const py = toPx(v)
      if (py == null) return
      const dy = Math.abs(py - y)
      const d = Math.hypot(dx, dy)
      if (d < nearest) [nearest, touched] = [d, p.x]
      if (dx <= COLUMN_PX && dy < height) [height, below] = [dy, p.x]
    })
  }
  if (touched >= 0) return touched
  return inHole || below < 0 ? under : below
}

/** Points with a value but none on either side: no line passes through them. */
export function lonePoints(points: ChartPoint[], key: string): Set<number> {
  const lone = new Set<number>()
  points.forEach((p, i) => {
    if (p[key] != null && points[i - 1]?.[key] == null && points[i + 1]?.[key] == null) lone.add(i)
  })
  return lone
}
