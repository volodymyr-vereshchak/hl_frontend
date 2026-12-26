import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  notifyApi,
  type AlarmPeriod,
  type AlarmScope,
  type AlarmSummary,
  type ScopeIds,
} from '@/api/notify'
import { useTreeData, useTreePlaces } from '@/features/archive/useTreeData'
import { unseenAlarms } from '@/lib/androidApp'
import { ALARMS_KEY, choiceQueue, SETTINGS_KEY, withChanges } from '@/lib/notifyChoice'
import { knownScope, scopeTree, tidyScope } from './lineScope'

const SUMMARY = [...ALARMS_KEY, 'summary']
const LIVE = {
  staleTime: 0,
  refetchOnMount: 'always' as const,
  refetchOnWindowFocus: 'always' as const,
}

export const ALARM_PERIODS: AlarmPeriod[] = ['last', '24h', '3d']
export const ALARM_SCOPES: AlarmScope[] = ['mine', 'all']

/** What of the summary the address names; anything else is the default. */
export function alarmView(params: URLSearchParams): { period: AlarmPeriod; scope: AlarmScope } {
  return {
    period: ALARM_PERIODS.find((p) => p === params.get('period')) ?? 'last',
    scope: ALARM_SCOPES.find((v) => v === params.get('scope')) ?? 'mine',
  }
}

/** Whether a summary of `period` has all that one of `other` has. */
export const covers = (period: AlarmPeriod, other: AlarmPeriod) =>
  ALARM_PERIODS.indexOf(period) >= ALARM_PERIODS.indexOf(other)

export const alarmsPath = (period: AlarmPeriod, scope: AlarmScope) =>
  `/m/alarms?period=${period}&scope=${scope}`

export const alarmCasesPath = (
  alarmId: number,
  lineId: number,
  period: AlarmPeriod,
  scope: AlarmScope,
) => `/m/alarms/line?type=${alarmId}&line=${lineId}&period=${period}&scope=${scope}`

/** A summary, with what the app had not shown to anybody when it was asked for. */
export interface AskedSummary extends AlarmSummary {
  token: string | null
  /** Which answer of all it is. */
  no: number
}
let answers = 0

/** `live`: for the summary screen, which always asks anew; the menu makes do with what is known. */
export function useAlarmSummary(period: AlarmPeriod, scope: AlarmScope, live: boolean) {
  return useQuery({
    queryKey: [...SUMMARY, period, scope],
    queryFn: async (): Promise<AskedSummary> => {
      // Before the request: a later alarm need not be in the answer.
      const token = unseenAlarms()?.token ?? null
      const data = await notifyApi.getSummary(period, scope)
      return { ...data, token, no: ++answers }
    },
    ...(live ? LIVE : null),
  })
}

/** Whether an answer has come since the screen began to show this period and these lines. */
export function useCameHere(view: string, no: number | undefined): boolean {
  const [since, setSince] = useState(() => ({ view, no: answers }))
  if (since.view !== view) setSince({ view, no: answers })
  return since.view === view && no !== undefined && no > since.no
}

/** The summary of the same choice, if one is at hand. */
export const useKnownSummary = (period: AlarmPeriod, scope: AlarmScope) =>
  useQueryClient().getQueryData<AskedSummary>([...SUMMARY, period, scope])

/** Whether some summary is at hand: then the switches still lead somewhere without a connection. */
export function useHasSummary(): boolean {
  const qc = useQueryClient()
  return qc.getQueriesData({ queryKey: SUMMARY }).some(([, data]) => data !== undefined)
}

export function useAlarmCases(view: {
  alarmId: number
  lineId: number
  period: AlarmPeriod
  scope: AlarmScope
  size: number
  page: number
}) {
  const { alarmId, lineId, period, scope, size, page } = view
  const list = [...ALARMS_KEY, 'cases', alarmId, lineId, period, scope]
  return useQuery({
    queryKey: [...list, size, page],
    // The rows before stay until the next page is here, but never another list's.
    placeholderData: (prev, query) =>
      list.every((part, i) => query?.queryKey[i] === part) ? prev : undefined,
    queryFn: () =>
      notifyApi.getCases({
        line_id: lineId,
        alarm_id: alarmId,
        period,
        scope,
        skip: page * size,
        limit: size,
      }),
  })
}

/** `live`: for the screens that build on the choice, which another device may have changed. */
export function useNotifySettings({ enabled = true, live = false } = {}) {
  const queue = choiceQueue(useQueryClient())
  return useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: queue.load,
    enabled,
    ...(live ? LIVE : null),
  })
}

/** Changes whenever answers about "my" lines stop being true. */
export function useChoiceEpoch(): number {
  const queue = choiceQueue(useQueryClient())
  return useSyncExternalStore(queue.subscribe, () => queue.read().epoch)
}

/** The settings with the changes not saved yet, and the way to make more of them. */
export function useNotifyChoice() {
  const queue = choiceQueue(useQueryClient())
  const { pending, error } = useSyncExternalStore(queue.subscribe, queue.read)
  useEffect(() => queue.watch(), [queue])
  const query = useNotifySettings({ live: true })
  const settings = useMemo(
    () => query.data && withChanges(query.data, pending),
    [query.data, pending],
  )
  return { query, settings, saving: pending.length > 0, error, save: queue.save }
}

/** The lines to choose from. `clean` takes a choice as this tree shows it. */
export function useScopeTree() {
  const query = useTreeData()
  const places = useTreePlaces()
  const { data, isSuccess, isStale, fetchStatus, refetch } = query
  const tree = useMemo(() => data && scopeTree(data), [data])
  const outdated = isSuccess && isStale && fetchStatus === 'idle'
  useEffect(() => {
    if (outdated) void refetch()
  }, [outdated, refetch])
  const fresh = isSuccess && !isStale
  const clean = useCallback(
    (scope: ScopeIds) =>
      // Only a tree that is complete and recent can tell what is no longer there.
      tree ? tidyScope(tree, fresh ? knownScope(tree, scope) : scope) : scope,
    [tree, fresh],
  )
  return { query, tree, places, clean }
}

/** The Android app on the server: null when there is none, undefined until known. */
export const useAppPackage = (enabled: boolean) =>
  useQuery({ queryKey: ['notify', 'app'], queryFn: notifyApi.getApp, enabled }).data
