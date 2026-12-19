import { getNiceTickValues } from 'recharts'
import type { ChartPoint } from '@/domain/chartThinning'
import { nf } from './format'

export interface AxisLabels {
  ticks: number[]
  text: (value: number) => string
  /** Room the labels need, in pixels, never less than `minWidth`. */
  width: number
}

/** Widths of a 10 px digit and of the tick mark with its margin. */
const CHAR_PX = 6
const TICK_PX = 10
const MAX_EXTRA_DIGITS = 6

/**
 * Ticks of a value axis with labels that all differ.
 *
 * The ticks are the ones recharts picks itself. Their labels are as short as
 * the size of the values allows; where that makes two of them read the same —
 * a nearly flat line, a period of one day — thousands are written out, and then
 * decimals are added until every label is its own.
 *
 * `thousands` is the suffix of shortened thousands; without it values are
 * always written out.
 */
export function axisLabels(
  points: ChartPoint[],
  keys: string[],
  { thousands, minWidth }: { thousands?: string; minWidth: number },
): AxisLabels | null {
  let min = Infinity
  let max = -Infinity
  for (const p of points)
    for (const k of keys) {
      const v = p[k]
      if (v == null) continue
      if (v < min) min = v
      if (v > max) max = v
    }
  if (min > max) return null
  const ticks = getNiceTickValues([min, max], 5, true)

  const digits = (v: number) => {
    const size = Math.abs(v)
    if (size >= 100) return 0
    return thousands != null || size >= 10 ? 1 : 2
  }
  const full = (extra: number) => (v: number) => nf(v, digits(v) + extra)
  const short = (extra: number) => (v: number) =>
    Math.abs(v) >= 1e4 ? `${nf(v / 1000, extra)}${thousands}` : full(0)(v)

  const ways = thousands != null ? [short(0), short(1)] : []
  for (let extra = 0; extra <= MAX_EXTRA_DIGITS; extra++) ways.push(full(extra))
  const distinct = (text: (v: number) => string) => new Set(ticks.map(text)).size === ticks.length
  const text = ways.find(distinct) ?? ways[ways.length - 1]
  const longest = Math.max(...ticks.map((v) => text(v).length))
  return { ticks, text, width: Math.max(minWidth, longest * CHAR_PX + TICK_PX) }
}
