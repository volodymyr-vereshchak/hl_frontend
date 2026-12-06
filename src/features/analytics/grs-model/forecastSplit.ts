/**
 * The model curve split by where its weather came from: days computed on
 * archive weather (fact) and days computed on forecast weather. Each output
 * keeps the input length; a day is in one of the two, except at a boundary,
 * where the forecast part also takes the neighbouring fact day so the two
 * lines join without a gap.
 */
export function splitByForecast(
  values: (number | null)[],
  forecast: boolean[],
): { fact: (number | null)[]; ahead: (number | null)[] } {
  const isF = (i: number) => !!forecast[i]
  const fact = values.map((v, i) => (isF(i) ? null : v))
  const ahead = values.map((v, i) => (isF(i) ? v : null))
  for (let i = 0; i < values.length; i++) {
    if (isF(i)) continue
    // A fact day next to a forecast day: the dashed part reaches it too.
    if ((i > 0 && isF(i - 1)) || (i + 1 < values.length && isF(i + 1))) ahead[i] = values[i]
  }
  return { fact, ahead }
}

/** Runs of consecutive forecast days, as first/last day for a ReferenceArea. */
export function forecastRanges(days: string[], forecast: boolean[]): { first: string; last: string }[] {
  const out: { first: string; last: string }[] = []
  days.forEach((d, i) => {
    if (!forecast[i]) return
    const run = out.at(-1)
    if (run && i > 0 && forecast[i - 1]) run.last = d
    else out.push({ first: d, last: d })
  })
  return out
}

/**
 * How days on forecast weather are shaded — shared by «Аналіз» and
 * «За лініями» so the two cannot drift apart: AnalysisTab's forecast hue at
 * the opacity of its episode areas, no stroke.
 */
export const forecastAreaFill = (dark: boolean) =>
  dark ? 'rgba(218,119,242,0.20)' : 'rgba(156,54,181,0.14)'
/** Under the episode/highlight areas (recharts' default for those is 100),
 *  above the grid (-100). */
export const FORECAST_AREA_Z = 50

export interface ForecastAreaSpan {
  /** Category days the ReferenceArea is anchored to. */
  x1: string
  x2: string
  /** Categories between x1 and x2 (0 only on a one-day chart). */
  steps: number
  /** Whether x1 / x2 is the neighbouring fact day, to be cut back by half a
   *  step so the shading ends midway between the two days. */
  trimLeft: boolean
  trimRight: boolean
}

/**
 * Where to shade forecast days on a category (point-scale) axis. A
 * ReferenceArea from a day to the same day has no width, and a run's edge
 * days would be only half covered — so every run is anchored one day out on
 * each side (where there is a day) and the drawn shape is trimmed back by
 * half a step: each forecast day gets its full slot, half a step either side.
 */
export function forecastAreaSpans(days: string[], forecast: boolean[]): ForecastAreaSpan[] {
  const index = new Map(days.map((d, i) => [d, i]))
  return forecastRanges(days, forecast).map((r) => {
    const i0 = index.get(r.first)!
    const i1 = index.get(r.last)!
    const a = i0 > 0 ? i0 - 1 : i0
    const b = i1 < days.length - 1 ? i1 + 1 : i1
    return { x1: days[a], x2: days[b], steps: b - a, trimLeft: a < i0, trimRight: b > i1 }
  })
}

/** The drawn box of a span, given the box between its anchors. */
export function trimForecastBox(
  span: Pick<ForecastAreaSpan, 'steps' | 'trimLeft' | 'trimRight'>,
  x: number,
  width: number,
): { x: number; width: number } {
  if (span.steps <= 0) return { x, width }
  const half = width / span.steps / 2
  const left = x + (span.trimLeft ? half : 0)
  const right = x + width - (span.trimRight ? half : 0)
  return { x: left, width: Math.max(0, right - left) }
}
