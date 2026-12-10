import { describe, it, expect, vi } from 'vitest'
import { parseCoordinates } from './coords'
import {
  archiveEndFromProbe,
  archiveLastDay,
  archiveProbeUrl,
  archiveRequestLastDay,
  parseAllowedRangeEnd,
  probeArchiveLastDay,
  splitGapsAt,
  weatherFileProblem,
  archiveUrl,
  forecastUrl,
  matchLocations,
  parseOpenMeteoCsv,
  parseOpenMeteoJson,
  parseWeatherFile,
  planRequests,
} from './openMeteo'

describe('coordinates from Google Maps', () => {
  it('reads a right-click pair', () => {
    expect(parseCoordinates('47.838310, 35.165560')).toEqual({ lat: 47.83831, lon: 35.16556 })
    expect(parseCoordinates('47.8383 35.1655')).toEqual({ lat: 47.8383, lon: 35.1655 })
    expect(parseCoordinates('47,8383; 35,1655')).toEqual({ lat: 47.8383, lon: 35.1655 })
  })

  it('reads degrees, minutes, seconds', () => {
    const p = parseCoordinates(`47°50'18.0"N 35°09'56.0"E`)!
    expect(p.lat).toBeCloseTo(47.838333, 5)
    expect(p.lon).toBeCloseTo(35.165556, 5)
  })

  it('prefers the place in a URL over where the camera looked', () => {
    const url =
      'https://www.google.com/maps/place/X/@47.80,35.10,15z/data=!4m6!3m5!1s0x0:0x0!8m2!3d47.8383!4d35.1655'
    expect(parseCoordinates(url)).toEqual({ lat: 47.8383, lon: 35.1655 })
    expect(parseCoordinates('https://www.google.com/maps/@47.8,35.1,14z')).toEqual({ lat: 47.8, lon: 35.1 })
    expect(parseCoordinates('https://maps.google.com/?q=47.8,35.1')).toEqual({ lat: 47.8, lon: 35.1 })
  })

  it('rejects junk and out-of-range values', () => {
    expect(parseCoordinates('')).toBeNull()
    expect(parseCoordinates('Запоріжжя')).toBeNull()
    expect(parseCoordinates('147.8, 35.1')).toBeNull()
  })
})

// Shapes copied from real Open-Meteo downloads (single and multi-location).
const DAILY_CSV = `latitude,longitude,elevation,utc_offset_seconds,timezone,timezone_abbreviation
47.83831,35.16556,88.0,7200,Europe/Kyiv,GMT+2

time,temperature_2m_mean (°C),temperature_2m_min (°C),temperature_2m_max (°C),wind_speed_10m_max (km/h),shortwave_radiation_sum (MJ/m²),precipitation_sum (mm)
2025-01-01,3.0,0.9,5.7,18.0,5.39,0.00
2025-01-02,4.8,1.2,8.8,,5.73,0.00
`

const HOURLY_MULTI_CSV = `location_id,latitude,longitude,elevation,utc_offset_seconds,timezone,timezone_abbreviation
0,47.800003,35.100006,88.0,7200,Europe/Kyiv,GMT+2
1,48.0,35.300003,77.0,7200,Europe/Kyiv,GMT+2

location_id,time,temperature_2m (°C),wind_speed_10m (km/h),shortwave_radiation (W/m²),precipitation (mm),relative_humidity_2m (%),snow_depth (m)
0,2024-12-20T00:00,4.2,NaN,NaN,NaN,93,0.00
0,2024-12-20T01:00,4.0,NaN,NaN,NaN,94,0.00
1,2024-12-20T00:00,3.1,7.2,0,0.1,90,0.00
`

describe('Open-Meteo files', () => {
  it('parses a single-location daily CSV and converts km/h', () => {
    const [loc] = parseOpenMeteoCsv(DAILY_CSV)
    expect(loc.latitude).toBe(47.83831)
    expect(loc.daily).toHaveLength(2)
    expect(loc.daily[0]).toMatchObject({ day: '2025-01-01', t_mean: 3, t_min: 0.9, t_max: 5.7, wind_max: 5, radiation: 5.39, precipitation: 0 })
    expect(loc.daily[1].wind_max).toBeNull()
  })

  it('parses a multi-location hourly CSV, NaN as missing, unknown columns ignored', () => {
    const locs = parseOpenMeteoCsv(HOURLY_MULTI_CSV)
    expect(locs).toHaveLength(2)
    expect(locs[0].hourly.map((r) => r.stamp)).toEqual(['2024-12-20T00:00:00', '2024-12-20T01:00:00'])
    expect(locs[0].hourly[0]).toMatchObject({ temperature: 4.2, wind_speed: null, humidity: 93, cloud_cover: null })
    expect(locs[1].hourly[0].wind_speed).toBe(2)
  })

  it('parses JSON, single and multi-location', () => {
    const one = {
      latitude: 47.8,
      longitude: 35.1,
      daily_units: { wind_speed_10m_max: 'm/s' },
      daily: { time: ['2026-01-01'], temperature_2m_mean: [-3.5], wind_speed_10m_max: [4.1] },
    }
    expect(parseOpenMeteoJson(JSON.stringify(one))[0].daily[0]).toMatchObject({ day: '2026-01-01', t_mean: -3.5, wind_max: 4.1, t_min: null })
    const many = [one, { ...one, latitude: 48 }]
    expect(parseWeatherFile(JSON.stringify(many)).map((l) => l.latitude)).toEqual([47.8, 48])
  })

  it('surfaces an API error', () => {
    expect(() => parseOpenMeteoJson('{"error":true,"reason":"end_date out of range"}')).toThrow('end_date')
  })
})

describe('requests and matching', () => {
  it('builds a readable archive URL with m/s wind', () => {
    const url = archiveUrl([{ lat: 47.8, lon: 35.1 }, { lat: 48, lon: 35.3 }], 'daily', '2026-01-01', '2026-01-31', 'csv')
    expect(url).toContain('latitude=47.80000,48.00000')
    expect(url).toContain('daily=temperature_2m_mean,')
    expect(url).toContain('timezone=Europe/Kyiv')
    expect(url).toContain('wind_speed_unit=ms')
    expect(url).toContain('format=csv')
  })

  it('stops a week short of today', () => {
    expect(archiveLastDay(new Date(2026, 10, 8))).toBe('2026-11-01')
  })

  it('requests the archive up to min(probe, today - 7)', () => {
    const today = new Date(2026, 11, 10)
    // Probe says yesterday: those days are preliminary, the fixed lag wins.
    expect(archiveRequestLastDay('2026-12-09', today)).toBe('2026-12-03')
    // The archive lags more than usual: the probe wins.
    expect(archiveRequestLastDay('2026-11-28', today)).toBe('2026-11-28')
    expect(archiveRequestLastDay('2026-12-03', today)).toBe('2026-12-03')
    // No probe (offline): the fixed lag alone.
    expect(archiveRequestLastDay(undefined, today)).toBe('2026-12-03')
  })

  it('caps the archive request across a year boundary and ignores an empty probe', () => {
    const today = new Date(2027, 0, 3)
    expect(archiveRequestLastDay('2027-01-02', today)).toBe('2026-12-27')
    expect(archiveRequestLastDay('2026-12-20', today)).toBe('2026-12-20')
    // An empty string is no probe: the fixed lag, not '' (which sorts first).
    expect(archiveRequestLastDay('', today)).toBe('2026-12-27')
  })

  it('asks only for the points with a gap, cut by calendar year, clipped to the archive end', () => {
    const gaps = Array.from({ length: 12 }, (_, i) => ({
      daily: i === 11 ? [{ first: '2026-03-01', last: '2026-03-05' }] : [],
      hourly: i === 0 ? [{ first: '2025-11-01', last: '2026-12-31' }] : [],
    }))
    const reqs = planRequests(gaps, '2026-11-01')
    expect(reqs).toEqual([
      { kind: 'daily', pointIndexes: [11], start: '2026-03-01', end: '2026-03-05' },
      { kind: 'hourly', pointIndexes: [0], start: '2025-11-01', end: '2025-12-31' },
      { kind: 'hourly', pointIndexes: [0], start: '2026-01-01', end: '2026-11-01' },
    ])
  })

  it('one old gap is its own small request; near gaps of a group merge', () => {
    const gaps = [
      { daily: [{ first: '2025-03-10', last: '2025-03-10' }], hourly: [] },
      { daily: [{ first: '2026-10-30', last: '2026-11-01' }], hourly: [] },
      { daily: [{ first: '2026-10-31', last: '2026-11-01' }], hourly: [] },
    ]
    expect(planRequests(gaps, '2026-11-01')).toEqual([
      { kind: 'daily', pointIndexes: [0], start: '2025-03-10', end: '2025-03-10' },
      { kind: 'daily', pointIndexes: [1, 2], start: '2026-10-30', end: '2026-11-01' },
    ])
  })

  it('builds a forecast URL for the past week and 16 days ahead', () => {
    const url = forecastUrl([{ lat: 47.8, lon: 35.1 }])
    expect(url).toContain('api.open-meteo.com/v1/forecast')
    expect(url).toContain('past_days=7')
    expect(url).toContain('forecast_days=16')
    expect(url).toContain('daily=temperature_2m_mean')
    expect(url).toContain('hourly=temperature_2m')
  })

  it('matches by order even when two points share one grid cell', () => {
    const points = [
      { lat: 47.81, lon: 35.11 },
      { lat: 47.99, lon: 35.31 },
      { lat: 48.01, lon: 35.29 }, // a few km from the previous one
    ]
    const cells = [
      { lat: 47.8, lon: 35.1 },
      { lat: 48.0, lon: 35.3 },
      { lat: 48.0, lon: 35.3 },
    ]
    expect(matchLocations(cells, points, [[0, 1, 2]])).toEqual([0, 1, 2])
  })

  it('falls back to the nearest point, and to nothing when too far', () => {
    const points = [
      { lat: 47.0, lon: 35.0 },
      { lat: 48.0, lon: 36.0 },
    ]
    expect(matchLocations([{ lat: 48.02, lon: 36.01 }], points)).toEqual([1])
    // Both within tolerance: the nearer wins, not the first of the group.
    const close = [
      { lat: 47.8, lon: 35.1 },
      { lat: 47.85, lon: 35.15 },
    ]
    expect(matchLocations([{ lat: 47.849, lon: 35.149 }], close)).toEqual([1])
    expect(matchLocations([{ lat: 50, lon: 30 }], points)).toEqual([null])
  })
})

describe('matching a file to a planned request', () => {
  it('takes the request whose points fit, even a non-contiguous one', () => {
    const points = [
      { lat: 47.0, lon: 35.0 },
      { lat: 48.0, lon: 35.3 },
      { lat: 47.5, lon: 35.6 },
      { lat: 48.0, lon: 35.3 }, // same cell as point 1
    ]
    const cells = [
      { lat: 48.0, lon: 35.3 },
      { lat: 48.0, lon: 35.3 },
    ]
    expect(matchLocations(cells, points, [[0, 2], [1, 3]])).toEqual([1, 3])
  })
})

describe('Open-Meteo archive availability', () => {
  const refusal = JSON.stringify({
    error: true,
    reason: "Parameter 'end_date' is out of allowed range from 1940-01-01 to 2026-11-29",
  })
  const answer = JSON.stringify({
    latitude: 47.8,
    longitude: 35.2,
    daily: {
      time: ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01'],
      temperature_2m_mean: [1.2, 0.4, null, null],
    },
  })

  it('asks one point for the last two weeks up to yesterday', () => {
    const url = new URL(archiveProbeUrl({ lat: 47.8, lon: 35.2 }, new Date(2026, 11, 6)))
    expect(url.origin + url.pathname).toBe('https://archive-api.open-meteo.com/v1/archive')
    expect(url.searchParams.get('start_date')).toBe('2026-11-22')
    expect(url.searchParams.get('end_date')).toBe('2026-12-05')
    expect(url.searchParams.get('daily')).toBe('temperature_2m_mean')
  })

  it('reads the allowed range of a refusal', () => {
    expect(parseAllowedRangeEnd("out of allowed range from 1940-01-01 to 2026-11-29")).toBe('2026-11-29')
    expect(parseAllowedRangeEnd('Cannot initialize WeatherVariable')).toBeNull()
    expect(archiveEndFromProbe(refusal)).toBe('2026-11-29')
  })

  it('takes the last day with a value of a normal answer', () => {
    expect(archiveEndFromProbe(answer)).toBe('2026-11-29')
    expect(archiveEndFromProbe(JSON.stringify([JSON.parse(answer)]))).toBe('2026-11-29')
  })

  it('knows nothing from junk, an all-null answer or another error', () => {
    expect(archiveEndFromProbe('<html>502</html>')).toBeNull()
    expect(archiveEndFromProbe(JSON.stringify({ daily: { time: ['2026-11-28'], temperature_2m_mean: [null] } }))).toBeNull()
    expect(archiveEndFromProbe(JSON.stringify({ error: true, reason: 'overloaded' }))).toBeNull()
  })

  it('probes through the given fetch and rejects without an answer', async () => {
    const ok = vi.fn(async () => new Response(refusal, { status: 400 }))
    await expect(probeArchiveLastDay(undefined, { fetchFn: ok, today: new Date(2026, 11, 6) })).resolves.toBe('2026-11-29')
    expect(ok).toHaveBeenCalledTimes(1)
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    await expect(probeArchiveLastDay(undefined, { fetchFn: offline })).rejects.toThrow('Failed to fetch')
    const junk = vi.fn(async () => new Response('<html></html>', { status: 502 }))
    await expect(probeArchiveLastDay(undefined, { fetchFn: junk })).rejects.toThrow('HTTP 502')
  })

  it('splits gaps at the archive end', () => {
    const r = splitGapsAt(
      [
        { first: '2026-10-01', last: '2026-10-03' },
        { first: '2026-11-25', last: '2026-12-05' },
        { first: '2026-12-10', last: '2026-12-11' },
      ],
      '2026-11-29',
    )
    expect(r.now).toEqual([
      { first: '2026-10-01', last: '2026-10-03' },
      { first: '2026-11-25', last: '2026-11-29' },
    ])
    expect(r.later).toEqual([
      { first: '2026-11-30', last: '2026-12-05' },
      { first: '2026-12-10', last: '2026-12-11' },
    ])
    expect(splitGapsAt([{ first: '2026-12-31', last: '2027-01-02' }], '2026-12-31').later).toEqual([
      { first: '2027-01-01', last: '2027-01-02' },
    ])
  })

  it('splits gaps at the archive end: boundary cases', () => {
    const last = '2026-11-29'
    // Nothing to split.
    expect(splitGapsAt([], last)).toEqual({ now: [], later: [] })
    // Ends exactly on the archive day: all of it now.
    expect(splitGapsAt([{ first: '2026-11-20', last }], last)).toEqual({
      now: [{ first: '2026-11-20', last }],
      later: [],
    })
    // Starts the day after: all of it later.
    expect(splitGapsAt([{ first: '2026-11-30', last: '2026-12-02' }], last)).toEqual({
      now: [],
      later: [{ first: '2026-11-30', last: '2026-12-02' }],
    })
    // Single days on either side, and on the archive day itself.
    expect(splitGapsAt([{ first: last, last }], last)).toEqual({ now: [{ first: last, last }], later: [] })
    expect(splitGapsAt([{ first: '2026-11-30', last: '2026-11-30' }], last)).toEqual({
      now: [],
      later: [{ first: '2026-11-30', last: '2026-11-30' }],
    })
    // Starts on the archive day: one day now, the rest later, no overlap.
    expect(splitGapsAt([{ first: last, last: '2026-12-01' }], last)).toEqual({
      now: [{ first: last, last }],
      later: [{ first: '2026-11-30', last: '2026-12-01' }],
    })
    // Ends the day after: the later part is that single day.
    expect(splitGapsAt([{ first: '2026-11-28', last: '2026-11-30' }], last)).toEqual({
      now: [{ first: '2026-11-28', last }],
      later: [{ first: '2026-11-30', last: '2026-11-30' }],
    })
    // Across a month end and over the DST change (Kyiv, 25.10.2026).
    expect(splitGapsAt([{ first: '2026-10-20', last: '2026-11-03' }], '2026-10-31').later).toEqual([
      { first: '2026-11-01', last: '2026-11-03' },
    ])
    expect(splitGapsAt([{ first: '2026-10-20', last: '2026-10-28' }], '2026-10-24').later).toEqual([
      { first: '2026-10-25', last: '2026-10-28' },
    ])
    expect(splitGapsAt([{ first: '2026-10-20', last: '2026-10-28' }], '2026-10-25').later).toEqual([
      { first: '2026-10-26', last: '2026-10-28' },
    ])
    expect(splitGapsAt([{ first: '2026-03-25', last: '2026-04-02' }], '2026-03-29').later).toEqual([
      { first: '2026-03-30', last: '2026-04-02' },
    ])
  })

  it('recognises an error saved instead of weather', () => {
    expect(weatherFileProblem(JSON.stringify({ error: true, reason: "Parameter 'end_date' is out of range" }))).toEqual({
      kind: 'reason',
      reason: "Parameter 'end_date' is out of range",
    })
    expect(weatherFileProblem(String.fromCharCode(0xfeff) + '<!DOCTYPE html><html><body>502 Bad Gateway</body></html>')).toEqual({ kind: 'error' })
    expect(weatherFileProblem('{"error":true}')).toEqual({ kind: 'error' })
    expect(weatherFileProblem('latitude,longitude\n1,2')).toBeNull()
    expect(weatherFileProblem('{"latitude":1}')).toBeNull()
  })
})
