import { api, ApiError } from '@/lib/apiClient'

/**
 * Alarm notifications: a user's own choice, the summary and the cases.
 *
 * Every time is the plant's wall clock without a zone ('YYYY-MM-DDTHH:MM:SS').
 * `as_of` and `data_until` are ENDS: data up to 14:00 end with the hour the
 * archives stamp 13:00.
 */
export type AlarmPeriod = 'last' | '24h' | '3d'
export type AlarmScope = 'mine' | 'all'

export interface AlarmName {
  id: number
  name_uk: string
  name_ru: string
}

export interface AlarmChoice extends AlarmName {
  description_uk: string | null
  description_ru: string | null
  default_on: boolean
}

/** A choice of lines as it was made: whole branches, whole ЛУМГ, single lines. */
export interface ScopeIds {
  branch_ids: number[]
  lumg_ids: number[]
  line_ids: number[]
}

export interface NotifySettings {
  alarms_configured: boolean
  scope_configured: boolean
  alarm_ids: number[]
  scope: ScopeIds
  /** Lines the choice comes to today. */
  lines_total: number
  /** The active preset. */
  alarms: AlarmChoice[]
}

/** What is left out stays as it was. */
export type NotifySettingsIn = Partial<Pick<NotifySettings, 'alarm_ids' | 'scope'>>

export interface AlarmSpan {
  period: AlarmPeriod
  scope: AlarmScope
  /** All null when the lines in question have no data at all. */
  as_of: string | null
  window_from: string | null
  period_from: string | null
  period_to: string | null
  update: { at: string; hours_from: string; hours_to: string } | null
}

export interface AlarmLineName {
  line_id: number
  line_name: string
  calc_name: string
  lumg_id: number
  lumg_name: string
  branch_id: number
  branch_name: string
}

interface AlarmTotals {
  count: number
  /** Null when none of the events has a duration. */
  total_s: number | null
  ongoing: boolean
}

export interface AlarmLineRow extends AlarmLineName, AlarmTotals {
  /** Null when the first one began before the window. */
  first_start: string | null
  before_window: boolean
  /** Null while one is going on. */
  last_end: string | null
  data_until: string
}

export interface AlarmTypeRow extends AlarmName, AlarmTotals {
  lines: AlarmLineRow[]
}

export interface AlarmSummary extends AlarmSpan {
  lines_total: number
  lines_with_alarms: number
  lines_ongoing: number
  alarms: AlarmTypeRow[]
}

export interface AlarmCase {
  key: string
  code: number
  name: string
  start: string | null
  before_window: boolean
  end: string | null
  ongoing: boolean
  duration_s: number | null
}

export interface AlarmCases extends AlarmSpan, AlarmTotals {
  alarm: AlarmName
  line: AlarmLineName
  data_until: string | null
  longest_s: number | null
  event_names: string[]
  total: number
  items: AlarmCase[]
}

export interface AppPackage {
  version: string
  /** Bytes. */
  size: number
  sha256: string
  file_name: string
}

export const notifyApi = {
  getSettings: () => api.get<NotifySettings>('/notify/settings'),
  /**
   * Sent once: a repeat may go out in the session of the next user, and save
   * for them what this one had chosen. `signal` calls it off with the session.
   */
  saveSettings: (data: NotifySettingsIn, signal?: AbortSignal) =>
    api.put<NotifySettings>('/notify/settings', data, { once: true, signal }),
  /** The Android app this server hands out, null when it has none. */
  getApp: () =>
    api.get<AppPackage>('/notify/app').catch((err: unknown) => {
      if (err instanceof ApiError && err.status === 404) return null
      throw err
    }),
  /** An ordinary link: the phone's download manager takes the file, with the session cookie. */
  appUrl: () => `${api.resolveBaseUrl()}/notify/app/download`,
  getSummary: (period: AlarmPeriod, scope: AlarmScope) =>
    api.get<AlarmSummary>('/notify/summary', { period, scope }),
  getCases: (params: {
    line_id: number
    alarm_id: number
    period: AlarmPeriod
    scope: AlarmScope
    skip: number
    limit: number
  }) => api.get<AlarmCases>('/notify/cases', params),
}
