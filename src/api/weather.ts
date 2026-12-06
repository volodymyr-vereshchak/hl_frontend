import { api } from '@/lib/apiClient'

/** Analytics weather (backend/api/endpoints/weather_ep.py). */

export type WeatherLineKind = 'physical' | 'virtual' | 'dpd'

export interface WeatherLineRef {
  kind: WeatherLineKind
  id: number
}

export interface WeatherCoverage {
  first: string | null
  last: string | null
  count: number
}

export interface WeatherPoint {
  id: number
  branch_id: number
  name: string
  latitude: number
  longitude: number
  lines: WeatherLineRef[]
  /** Archive coverage only — a forecast does not make a day "have weather". */
  daily: WeatherCoverage
  hourly: WeatherCoverage
  /** Last day the stored forecast reaches, and when it was fetched. */
  forecast_until: string | null
  forecast_updated_at: string | null
}

/** 'archive' — ERA5 reanalysis (what happened); 'forecast' — replaced by the
 *  archive once the day is published. */
export type WeatherSource = 'archive' | 'forecast'
export interface WeatherStored {
  point_id: number
  source: WeatherSource
  updated_at: string | null
}

export interface WeatherPointInput {
  name: string
  latitude: number
  longitude: number
  lines: WeatherLineRef[]
}

/** °C, mm, m/s, MJ/m². */
export interface WeatherDailyRow {
  day: string
  t_mean: number | null
  t_min: number | null
  t_max: number | null
  precipitation: number | null
  wind_max: number | null
  radiation: number | null
  /** Mean relative humidity, %. */
  humidity?: number | null
  /** WMO weather code — what the forecast pictures are drawn from. */
  weather_code?: number | null
}

/** °C, %, m/s, W/m², mm, %. `stamp` is the hour's local start, ISO without zone. */
export interface WeatherHourlyRow {
  stamp: string
  temperature: number | null
  humidity: number | null
  wind_speed: number | null
  radiation: number | null
  precipitation: number | null
  cloud_cover: number | null
  weather_code?: number | null
}

export interface DateRange {
  first: string
  last: string
}

export interface WeatherPlan {
  archive_first: string | null
  archive_last: string | null
  /** Days the 1С figures of the GRS consumption models cover. */
  grs_first: string | null
  grs_last: string | null
  points: { point_id: number; daily: DateRange[]; hourly: DateRange[] }[]
}

export const weatherApi = {
  points: (branchId: number) => api.get<WeatherPoint[]>('/weather/points', { branch_id: branchId }),
  create: (branchId: number, data: WeatherPointInput) =>
    api.post<WeatherPoint>('/weather/points', { branch_id: branchId, ...data }),
  update: (id: number, data: Partial<WeatherPointInput>) =>
    api.patch<WeatherPoint>(`/weather/points/${id}`, data),
  remove: (id: number) => api.delete<void>(`/weather/points/${id}`),
  plan: (branchId: number, from?: string, to?: string) =>
    api.get<WeatherPlan>('/weather/plan', { branch_id: branchId, date_from: from, date_to: to }),
  import: (
    pointId: number,
    daily: WeatherDailyRow[],
    hourly: WeatherHourlyRow[],
    source: WeatherSource = 'archive',
  ) =>
    api.post<{ daily: number; hourly: number }>('/weather/import', {
      point_id: pointId,
      source,
      daily,
      hourly,
    }),
  daily: (pointIds: number[], from: string, to: string) =>
    api.get<(WeatherDailyRow & WeatherStored)[]>('/weather/daily', {
      point_id: pointIds,
      date_from: from,
      date_to: to,
    }),
  hourly: (pointIds: number[], from: string, to: string) =>
    api.get<(WeatherHourlyRow & WeatherStored)[]>('/weather/hourly', {
      point_id: pointIds,
      date_from: from,
      date_to: to,
    }),
}

/** The server-side daily download (backend/services/weather_refresh.py). */
export interface WeatherAuto {
  auto_enabled: boolean
  refresh_time: string
  status: 'idle' | 'running' | 'done' | 'error'
  started_at: string | null
  finished_at: string | null
  error: string | null
  /** "daily / hourly" rows the last run wrote. */
  result: string | null
  /** Next daily run; null only when auto is off (it stays set while a run
   *  is going). Naive
   *  Europe/Kyiv local ISO ("2026-12-07T12:00:00"). Optional for older servers. */
  next_run_at?: string | null
  /** Retry after a failed scheduled attempt: set only when auto is on,
   *  nothing runs, 0 < failed_attempts < 3 and it comes before the next
   *  slot. Same format as next_run_at. */
  next_retry_at?: string | null
  /** What started the current/last run. */
  trigger?: 'auto' | 'manual'
  /** Failed scheduled attempts in the current daily cycle, 0..3; manual
   *  runs leave it alone. */
  failed_attempts?: number
}

export const weatherAutoApi = {
  get: () => api.get<WeatherAuto>('/weather/auto'),
  save: (data: Partial<Pick<WeatherAuto, 'auto_enabled' | 'refresh_time'>>) =>
    api.put<WeatherAuto>('/weather/auto', data),
  runNow: () => api.post<WeatherAuto>('/weather/auto/run'),
}
