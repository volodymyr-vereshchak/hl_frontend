/**
 * Open-Meteo historical weather (ERA5 reanalysis): request URLs and parsers.
 *
 * Production has no internet, so the same requests serve two paths:
 *   online  — the browser fetches the JSON itself;
 *   offline — the page shows the CSV links, somebody downloads them on a
 *             machine with internet and uploads the files back.
 * Both end in the same rows, posted to /weather/import.
 *
 * A request carries up to POINTS_PER_REQUEST points and one calendar year.
 * Open-Meteo answers locations in request order and snaps each to its grid
 * cell, so two GRS a few km apart can come back with identical coordinates —
 * a file is matched back to points by that order (see matchLocations), with
 * the coordinates only as a check.
 */
import type { WeatherDailyRow, WeatherHourlyRow } from '@/api/weather'
import { distanceKm, type LatLon } from './coords'

export const ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive'
export const POINTS_PER_REQUEST = 10
export const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast'
/** The forecast API's maximum horizon; the first days are the reliable ones. */
export const FORECAST_DAYS = 16
/** Past days taken with the forecast: the week the archive has not published. */
export const FORECAST_PAST_DAYS = 7
/** Gaps closer than this join one request (see planRequests). */
export const MERGE_GAP_DAYS = 30
/**
 * The reanalysis is published with a delay of several days and the archive
 * API refuses an end date past what it has, so requests stop this many days
 * before today. Later runs pick the rest up from the plan.
 *
 * Must match backend `ARCHIVE_LAG_DAYS` in backend/db/dao/weather_dao.py:
 * the browser and the server write the archive up to the same day.
 */
export const ARCHIVE_LAG_DAYS = 7
/** A returned grid cell further than this from the point means a wrong file. */
export const MATCH_TOLERANCE_KM = 25

export type WeatherKind = 'daily' | 'hourly'

const DAILY_VARS: Record<string, keyof WeatherDailyRow> = {
  temperature_2m_mean: 't_mean',
  temperature_2m_min: 't_min',
  temperature_2m_max: 't_max',
  precipitation_sum: 'precipitation',
  wind_speed_10m_max: 'wind_max',
  shortwave_radiation_sum: 'radiation',
  relative_humidity_2m_mean: 'humidity',
  weather_code: 'weather_code',
}
const HOURLY_VARS: Record<string, keyof WeatherHourlyRow> = {
  temperature_2m: 'temperature',
  relative_humidity_2m: 'humidity',
  wind_speed_10m: 'wind_speed',
  shortwave_radiation: 'radiation',
  precipitation: 'precipitation',
  cloud_cover: 'cloud_cover',
  weather_code: 'weather_code',
}
const WIND = new Set(['wind_speed_10m_max', 'wind_speed_10m'])

export interface WeatherRequest {
  kind: WeatherKind
  /** Indexes into the id-sorted point list the request was built from. */
  pointIndexes: number[]
  start: string
  end: string
}

export interface ParsedLocation {
  latitude: number
  longitude: number
  daily: WeatherDailyRow[]
  hourly: WeatherHourlyRow[]
}

const pad = (n: number) => String(n).padStart(2, '0')
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** Last day the archive can be asked for today. */
export function archiveLastDay(today = new Date()): string {
  const d = new Date(today)
  d.setDate(d.getDate() - ARCHIVE_LAG_DAYS)
  return isoDay(d)
}

/**
 * The last day the browser may request from the archive: the probed end, but
 * never past archiveLastDay. The archive API answers up to yesterday, yet its
 * recent days are preliminary (ECMWF IFS, not ERA5 reanalysis, which lags
 * ~5 days); written as source='archive' they would freeze in our DB. The
 * fixed lag is the one the server uses. No probe = the fixed lag alone.
 */
export function archiveRequestLastDay(probed: string | undefined, today = new Date()): string {
  const cap = archiveLastDay(today)
  return probed && probed < cap ? probed : cap
}

export function archiveUrl(points: LatLon[], kind: WeatherKind, start: string, end: string, format: 'json' | 'csv'): string {
  const vars = Object.keys(kind === 'daily' ? DAILY_VARS : HOURLY_VARS).join(',')
  const p = new URLSearchParams({
    latitude: points.map((x) => x.lat.toFixed(5)).join(','),
    longitude: points.map((x) => x.lon.toFixed(5)).join(','),
    start_date: start,
    end_date: end,
    [kind]: vars,
    timezone: 'Europe/Kyiv',
    wind_speed_unit: 'ms',
  })
  if (format === 'csv') p.set('format', 'csv')
  // URLSearchParams encodes the commas; Open-Meteo reads both, plain is readable.
  return `${ARCHIVE_URL}?${p.toString().replace(/%2C/g, ',').replace(/%2F/g, '/')}`
}

const dayNum = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000

/**
 * The requests that close the given gaps — the same plan the server builds
 * (plan_requests in backend/services/weather_refresh.py).
 *
 * Points go in fixed groups of POINTS_PER_REQUEST by their position in the
 * id-sorted list. Within a group the gaps of all its points are merged into
 * segments (runs closer than MERGE_GAP_DAYS join one), and a segment is asked
 * for only for the points that have a gap in it — one old missing day costs a
 * request for that day, not a re-download of everything since. Segments are
 * cut into calendar years and clipped to lastDay.
 */
export function planRequests(
  gaps: { daily: { first: string; last: string }[]; hourly: { first: string; last: string }[] }[],
  lastDay: string,
): WeatherRequest[] {
  const out: WeatherRequest[] = []
  for (const kind of ['daily', 'hourly'] as const) {
    for (let g = 0; g < gaps.length; g += POINTS_PER_REQUEST) {
      const runs: { first: string; last: string; i: number }[] = []
      for (let i = g; i < Math.min(g + POINTS_PER_REQUEST, gaps.length); i++) {
        for (const r of gaps[i][kind]) {
          if (r.first <= lastDay) runs.push({ first: r.first, last: r.last > lastDay ? lastDay : r.last, i })
        }
      }
      runs.sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : a.i - b.i))
      const segments: { first: string; last: string; idx: Set<number> }[] = []
      for (const r of runs) {
        const seg = segments.at(-1)
        if (seg && dayNum(r.first) - dayNum(seg.last) <= MERGE_GAP_DAYS) {
          if (r.last > seg.last) seg.last = r.last
          seg.idx.add(r.i)
        } else {
          segments.push({ first: r.first, last: r.last, idx: new Set([r.i]) })
        }
      }
      for (const seg of segments) {
        const idx = [...seg.idx].sort((a, b) => a - b)
        const y0 = Number(seg.first.slice(0, 4))
        const y1 = Number(seg.last.slice(0, 4))
        for (let y = y0; y <= y1; y++) {
          out.push({
            kind,
            pointIndexes: idx,
            start: y === y0 ? seg.first : `${y}-01-01`,
            end: y === y1 ? seg.last : `${y}-12-31`,
          })
        }
      }
    }
  }
  return out
}

/** Forecast for a group of points: the past week (until the archive has it)
 *  and FORECAST_DAYS ahead, daily and hourly in one request. */
export function forecastUrl(points: LatLon[]): string {
  const p = new URLSearchParams({
    latitude: points.map((x) => x.lat.toFixed(5)).join(','),
    longitude: points.map((x) => x.lon.toFixed(5)).join(','),
    daily: Object.keys(DAILY_VARS).join(','),
    hourly: Object.keys(HOURLY_VARS).join(','),
    timezone: 'Europe/Kyiv',
    wind_speed_unit: 'ms',
    past_days: String(FORECAST_PAST_DAYS),
    forecast_days: String(FORECAST_DAYS),
  })
  return `${FORECAST_URL}?${p.toString().replace(/%2C/g, ',').replace(/%2F/g, '/')}`
}

// ── parsing ────────────────────────────────────────────────────────────────

function windFactor(unit: string | undefined): number {
  const u = (unit ?? '').toLowerCase().replace(/\s/g, '')
  if (u === 'km/h') return 1 / 3.6
  if (u === 'mp/h' || u === 'mph') return 0.44704
  if (u === 'kn' || u === 'knots') return 0.514444
  return 1
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).trim())
  return Number.isFinite(n) ? n : null
}

function rowsFrom<T extends object>(
  times: string[],
  columns: Record<string, (string | number | null)[]>,
  units: Record<string, string | undefined>,
  vars: Record<string, keyof T>,
  timeKey: keyof T,
  toTime: (t: string) => string,
): T[] {
  return times.map((t, i) => {
    const row = { [timeKey]: toTime(t) } as Record<string, unknown>
    for (const [src, dst] of Object.entries(vars)) {
      let v = num(columns[src]?.[i])
      if (v != null && WIND.has(src)) v = Math.round(v * windFactor(units[src]) * 100) / 100
      row[dst as string] = v
    }
    return row as T
  })
}

const hourStamp = (t: string) => (t.length === 16 ? `${t}:00` : t)
const dayStamp = (t: string) => t.slice(0, 10)

interface OpenMeteoJson {
  latitude: number
  longitude: number
  daily?: Record<string, (number | null)[]> & { time: string[] }
  daily_units?: Record<string, string>
  hourly?: Record<string, (number | null)[]> & { time: string[] }
  hourly_units?: Record<string, string>
  error?: boolean
  reason?: string
}

export function parseOpenMeteoJson(text: string): ParsedLocation[] {
  const data = JSON.parse(text) as OpenMeteoJson | OpenMeteoJson[]
  const list = Array.isArray(data) ? data : [data]
  return list.map((loc) => {
    if (loc.error) throw new Error(loc.reason ?? 'Open-Meteo: помилка')
    return {
      latitude: loc.latitude,
      longitude: loc.longitude,
      daily: loc.daily
        ? rowsFrom<WeatherDailyRow>(loc.daily.time, loc.daily, loc.daily_units ?? {}, DAILY_VARS, 'day', dayStamp)
        : [],
      hourly: loc.hourly
        ? rowsFrom<WeatherHourlyRow>(loc.hourly.time, loc.hourly, loc.hourly_units ?? {}, HOURLY_VARS, 'stamp', hourStamp)
        : [],
    }
  })
}

const splitCsv = (line: string) => line.split(',').map((c) => c.trim())

/** "temperature_2m (°C)" → ["temperature_2m", "°C"]. */
function headerName(h: string): [string, string | undefined] {
  const m = h.match(/^([a-z0-9_]+)\s*(?:\((.*)\))?$/i)
  return m ? [m[1], m[2]] : [h, undefined]
}

/**
 * Open-Meteo CSV: a block of location metadata (with a leading location_id
 * column when there are several), a blank line, then one or more data blocks
 * (hourly and/or daily), each with its own header and blank-line separated.
 */
export function parseOpenMeteoCsv(text: string): ParsedLocation[] {
  const blocks = text
    .replace(/^﻿/, '')
    .split(/\r?\n\s*\r?\n/)
    .map((b) => b.split(/\r?\n/).filter((l) => l.trim() !== ''))
    .filter((b) => b.length > 0)
  if (blocks.length < 2) throw new Error('Файл не схожий на CSV Open-Meteo')

  const metaHead = splitCsv(blocks[0][0])
  const latCol = metaHead.indexOf('latitude')
  const lonCol = metaHead.indexOf('longitude')
  if (latCol < 0 || lonCol < 0) throw new Error('У CSV немає координат (latitude/longitude)')
  const locations: ParsedLocation[] = blocks[0].slice(1).map((l) => {
    const c = splitCsv(l)
    return { latitude: Number(c[latCol]), longitude: Number(c[lonCol]), daily: [], hourly: [] }
  })

  for (const block of blocks.slice(1)) {
    const head = splitCsv(block[0]).map(headerName)
    const names = head.map(([n]) => n)
    const units: Record<string, string | undefined> = Object.fromEntries(head)
    const locCol = names.indexOf('location_id')
    const timeCol = names.indexOf('time')
    if (timeCol < 0) continue
    // Columns per location, then rows through the shared builder.
    const perLoc = new Map<number, { times: string[]; cols: Record<string, string[]> }>()
    for (const line of block.slice(1)) {
      const c = splitCsv(line)
      const li = locCol >= 0 ? Number(c[locCol]) : 0
      if (!perLoc.has(li)) perLoc.set(li, { times: [], cols: {} })
      const acc = perLoc.get(li)!
      acc.times.push(c[timeCol])
      names.forEach((n, i) => {
        if (i === timeCol || i === locCol) return
        ;(acc.cols[n] ??= []).push(c[i])
      })
    }
    for (const [li, acc] of perLoc) {
      const loc = locations[li]
      if (!loc) throw new Error(`CSV: дані для невідомої локації ${li}`)
      const hourly = acc.times[0]?.includes('T')
      if (hourly) {
        loc.hourly.push(...rowsFrom<WeatherHourlyRow>(acc.times, acc.cols, units, HOURLY_VARS, 'stamp', hourStamp))
      } else {
        loc.daily.push(...rowsFrom<WeatherDailyRow>(acc.times, acc.cols, units, DAILY_VARS, 'day', dayStamp))
      }
    }
  }
  return locations
}

export function parseWeatherFile(text: string): ParsedLocation[] {
  const t = text.trimStart()
  return t.startsWith('{') || t.startsWith('[') ? parseOpenMeteoJson(t) : parseOpenMeteoCsv(text)
}

/**
 * Which point each location of a file belongs to. First by order: a file from
 * one of our requests lists its locations in the order of that request's
 * points. `candidates` are the index lists of the requests on offer now (the
 * current plan); the first one whose points all lie within
 * MATCH_TOLERANCE_KM of the locations wins — coordinates alone cannot tell
 * two GRS in one grid cell apart. Failing that (an older plan, a file from
 * elsewhere), each location goes to the nearest point within tolerance.
 * null = no point is close enough.
 */
export function matchLocations(
  locations: LatLon[],
  points: LatLon[],
  candidates: number[][] = [],
): (number | null)[] {
  const n = locations.length
  // A single location says nothing by its order: it goes to the nearest point.
  if (n > 1) {
    const fits = (idx: number[]) =>
      idx.length === n && idx.every((pi, i) => points[pi] && distanceKm(locations[i], points[pi]) <= MATCH_TOLERANCE_KM)
    const hit = candidates.find(fits)
    if (hit) return [...hit]
  }
  return locations.map((l) => {
    let best: number | null = null
    let bestD = MATCH_TOLERANCE_KM
    points.forEach((p, i) => {
      const d = distanceKm(l, p)
      if (d <= bestD) {
        bestD = d
        best = i
      }
    })
    return best
  })
}

// ── archive availability ───────────────────────────────────────────────────

/** Days back the availability probe looks: well past the usual 5-7 day lag. */
export const PROBE_BACK_DAYS = 14
/** Anywhere will do — ERA5 is published for the whole globe at once. */
export const PROBE_FALLBACK_POINT: LatLon = { lat: 48.5, lon: 32.0 }

/** A tiny archive request (one point, one daily variable) from
 *  today - PROBE_BACK_DAYS to yesterday. */
export function archiveProbeUrl(point: LatLon, today = new Date()): string {
  const start = new Date(today)
  start.setDate(start.getDate() - PROBE_BACK_DAYS)
  const end = new Date(today)
  end.setDate(end.getDate() - 1)
  const p = new URLSearchParams({
    latitude: point.lat.toFixed(5),
    longitude: point.lon.toFixed(5),
    start_date: isoDay(start),
    end_date: isoDay(end),
    daily: 'temperature_2m_mean',
    timezone: 'Europe/Kyiv',
  })
  return `${ARCHIVE_URL}?${p.toString()}`
}

/** The end of the range named in an Open-Meteo refusal:
 *  "Parameter 'end_date' is out of allowed range from 1940-01-01 to 2026-11-29". */
export function parseAllowedRangeEnd(reason: string): string | null {
  const m = reason.match(/allowed range from \d{4}-\d{2}-\d{2} to (\d{4}-\d{2}-\d{2})/i)
  return m ? m[1] : null
}

/**
 * The last day the archive has, read from the probe's answer: the allowed
 * range of a refusal, or the last day with a value of a normal answer.
 * null = the answer tells nothing (no values at all, an unrelated error).
 */
export function archiveEndFromProbe(text: string): string | null {
  let raw: OpenMeteoJson | OpenMeteoJson[]
  try {
    raw = JSON.parse(text) as OpenMeteoJson | OpenMeteoJson[]
  } catch {
    return null
  }
  const data = Array.isArray(raw) ? raw[0] : raw
  if (!data || typeof data !== 'object') return null
  if (data.error) return parseAllowedRangeEnd(String(data.reason ?? ''))
  const time = data.daily?.time ?? []
  const values = data.daily?.temperature_2m_mean ?? []
  for (let i = time.length - 1; i >= 0; i--) {
    if (values[i] != null) return dayStamp(time[i])
  }
  return null
}

export type ProbeFetch = (url: string, init?: RequestInit) => Promise<Response>

/**
 * Asks Open-Meteo (from the browser) which day its archive reaches. Rejects
 * when there is no answer — no internet, a timeout, nothing readable.
 */
export async function probeArchiveLastDay(
  point: LatLon = PROBE_FALLBACK_POINT,
  { fetchFn = fetch, today = new Date(), timeoutMs = 10_000 }: { fetchFn?: ProbeFetch; today?: Date; timeoutMs?: number } = {},
): Promise<string> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const resp = await fetchFn(archiveProbeUrl(point, today), { signal: ctrl.signal })
    const day = archiveEndFromProbe(await resp.text())
    if (!day) throw new Error(`Open-Meteo: HTTP ${resp.status}`)
    return day
  } finally {
    clearTimeout(timer)
  }
}

/** Gap ranges split at the archive's last day: what can be had now, and what
 *  Open-Meteo has not published yet (the forecast covers those). */
export function splitGapsAt(
  ranges: { first: string; last: string }[],
  lastDay: string,
): { now: { first: string; last: string }[]; later: { first: string; last: string }[] } {
  const now: { first: string; last: string }[] = []
  const later: { first: string; last: string }[] = []
  const next = isoDay(new Date(Date.parse(`${lastDay}T12:00:00`) + 86_400_000))
  for (const r of ranges) {
    if (r.last <= lastDay) now.push(r)
    else if (r.first > lastDay) later.push(r)
    else {
      now.push({ first: r.first, last: lastDay })
      later.push({ first: next, last: r.last })
    }
  }
  return { now, later }
}

/**
 * What an unreadable weather file actually holds when it is not weather:
 * Open-Meteo's JSON refusal (its reason), or an error without one — an HTML
 * page saved instead of the data. null = just not a weather file.
 */
export function weatherFileProblem(text: string): { kind: 'reason'; reason: string } | { kind: 'error' } | null {
  const t = text.replace(/^\uFEFF/, '').trimStart()
  if (t.startsWith('<')) return { kind: 'error' }
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      const data = JSON.parse(t) as { error?: unknown; reason?: unknown } | { error?: unknown; reason?: unknown }[]
      const first = Array.isArray(data) ? data[0] : data
      if (first && typeof first === 'object' && (first.error || first.reason)) {
        return first.reason ? { kind: 'reason', reason: String(first.reason) } : { kind: 'error' }
      }
    } catch {
      return null
    }
  }
  return null
}
