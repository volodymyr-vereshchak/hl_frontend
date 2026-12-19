import { useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  branchApi,
  lumgApi,
  lineApi,
  dpdLineApi,
  paramArchiveApi,
  archiveDataApi,
} from '@/api/entities'
import {
  OverviewCalculator,
  type HourlyRecord,
  type ParamsMap,
  type PressureReading,
  type VolumeComparison,
  type FlowComparison,
  type LineVolumeComparison,
} from '@/domain/overviewCalculator'
import type { Line } from '@/types'
import { dpdLineMeta, physicalLineMeta } from '@/domain/lineMeta'
import { TOPOLOGY_KEYS } from '@/lib/topologyKeys'
import type { LineMeta } from '@/store/selectionStore'

export interface LumgGroup {
  lumgId: number
  lumgName: string
  lineIds: number[]
}

export interface OverviewData {
  totalVolume24h: number
  volumeComparison: VolumeComparison
  flowComparisons: FlowComparison[]
  volumeComparisons: LineVolumeComparison[]
  pressures: Record<number, PressureReading>
  lineNames: Record<number, string>
  /** What opening a line's archive needs, so no screen loads the tree for it. */
  lineMeta: Record<number, LineMeta>
  lumgGroups: LumgGroup[]
  activeLines: number
  totalLines: number
  currentPeriod: { start: Date; end: Date }
}

/**
 * The server answered and there is nothing to show. A class of its own, so a
 * screen can tell this from a failure.
 */
export class OverviewEmptyError extends Error {
  /** Locale key of the explanation. */
  reasonKey: string
  constructor(message: string, reasonKey: string) {
    super(message)
    this.name = 'OverviewEmptyError'
    this.reasonKey = reasonKey
  }
}

const fmtDate = (d: Date) => d.toISOString().split('T')[0]
const maxTs = (rows: HourlyRecord[]): number | null => {
  const ts = rows.map((r) => (r.period ? new Date(r.period).getTime() : NaN)).filter((t) => !isNaN(t))
  return ts.length ? Math.max(...ts) : null
}

/** Branches + lumgs, loaded once (topology is stable). */
export function useTopology() {
  return useQuery({
    queryKey: TOPOLOGY_KEYS.overview,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [branches, lumgs] = await Promise.all([branchApi.getAll(), lumgApi.getAll()])
      return { branches, lumgs }
    },
  })
}

/**
 * The newest hour the archive holds, asked once a minute while the tab is
 * visible. Its error is also the cheapest sign of a lost connection.
 */
export function useLastPeriod(poll = true) {
  return useQuery({
    queryKey: ['hourly-last-period'],
    queryFn: () => archiveDataApi.getLastPeriod(),
    refetchInterval: poll ? 60_000 : false,
    // A hidden tab has nothing to show; it catches up on focus instead.
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 0,
  })
}

/**
 * Watches for a new hostlib import and refreshes the overview when one lands.
 *
 * The overview itself is expensive — a dozen requests and a full recompute —
 * so it is not what gets polled. `/hourly_last_period/` is a single
 * `SELECT max(period)`, cheap enough to ask once a minute; the overview is
 * invalidated only when that value actually moves. Without this the screen sat
 * on whatever it loaded and only refreshed if the user navigated away and back.
 */
function useRefreshOnNewData() {
  const qc = useQueryClient()
  const { data: lastPeriod } = useLastPeriod()

  const seen = useRef<number | null>(null)
  useEffect(() => {
    const ts = lastPeriod ? lastPeriod.getTime() : null
    if (ts == null) return
    // First reading only records the baseline: the data it describes is the
    // data already on screen.
    if (seen.current !== null && ts !== seen.current) {
      qc.invalidateQueries({ queryKey: ['overview'] })
    }
    seen.current = ts
  }, [lastPeriod, qc])
}

/**
 * Overview metrics for a branch — ported from the old useOverviewData.loadData:
 * load report lines (physical + DPD), dP params, and last-24h hourly data, then
 * compute totals/comparisons/pressures via OverviewCalculator.
 */
export function useOverviewData(branchId: number | null) {
  const topology = useTopology()
  const lumgs = topology.data?.lumgs ?? []
  useRefreshOnNewData()

  const query = useQuery({
    queryKey: ['overview', branchId],
    // On the data, not on the last fetch: a failed background refresh of the
    // branch list leaves the list in place, and must not switch this query off
    // — a retry would then have nothing to run.
    enabled: branchId != null && !!topology.data,
    // Coming back to the tab should show the current state of the station, not
    // whatever was true when it was last opened.
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<OverviewData> => {
      const branchLumgIds = lumgs.filter((l) => l.branch_id === branchId).map((l) => l.id)
      if (branchLumgIds.length === 0) throw new OverviewEmptyError('Немає ЛУМГ для філії', 'noLumgsForBranch')

      const lineToLumg: Record<number, number> = {}
      const linesResponses = await Promise.all(
        branchLumgIds.map(async (lumgId) => {
          const arr = await lineApi.getByLumg(lumgId)
          arr.forEach((line) => (lineToLumg[line.id] = lumgId))
          return arr
        }),
      )
      let lines: Line[] = linesResponses.flat().filter((l) => (l as { include_in_report?: boolean }).include_in_report)
      const physReportIds = lines.map((l) => l.id)

      // DPD report lines join next to physical ones.
      // A branch without any answers an empty list, so a failure here is a real
      // one. Passed on: swallowed, it left these lines out of the 24h total.
      const dpdAll = await dpdLineApi.getByBranch(branchId!)
      const dpdReportLines = dpdAll.filter((l) => l.include_in_report && l.active !== false)
      dpdReportLines.forEach((dl) => {
        lineToLumg[dl.id] =
          dl.lumg_id && branchLumgIds.includes(dl.lumg_id) ? dl.lumg_id : branchLumgIds[0]
      })
      const dpdReportIds = dpdReportLines.map((l) => l.id)
      lines = [...lines, ...(dpdReportLines as unknown as Line[])]
      const reportLineIds = [...physReportIds, ...dpdReportIds]
      if (reportLineIds.length === 0) throw new OverviewEmptyError('Немає ліній, позначених «В огляді», у цій філії', 'noReportLinesForBranch')

      // dP params.
      const paramsMap: ParamsMap = {}
      try {
        const paramsData = await paramArchiveApi.getParamsForLines(physReportIds)
        paramsData.forEach((p) => {
          if (p && p.line_id != null) {
            paramsMap[p.line_id] = { min_dp: p.min_dp || 0, max_dp: p.max_dp || 100 }
          }
        })
      } catch {
        /* defaults */
      }

      const dpdWindow = (() => {
        const now = new Date()
        return { from: fmtDate(new Date(now.getTime() - 3 * 864e5)), to: fmtDate(new Date(now.getTime() + 2 * 864e5)) }
      })()
      const [physHourly, dpdHourly] = await Promise.all([
        physReportIds.length ? archiveDataApi.getHourlyDataLast24h(physReportIds) : Promise.resolve([]),
        dpdReportIds.length
          ? dpdLineApi.getHourlyData(dpdReportIds, dpdWindow.from, dpdWindow.to)
          : Promise.resolve([]),
      ])
      const allHourlyData: HourlyRecord[] = [...physHourly, ...dpdHourly]
      if (allHourlyData.length === 0) throw new OverviewEmptyError('Немає даних за останні 24 години', 'noDataFor24h')

      const physEndMs = maxTs(physHourly)
      const dpdEndMs = maxTs(dpdHourly)
      if (physEndMs === null && dpdEndMs === null) throw new OverviewEmptyError('Не вдалося визначити часові межі', 'noTimeBoundsError')

      // Per-line 24h windows anchored on each line's own latest record.
      const window24 = (rows: HourlyRecord[], endMs: number | null) => {
        if (endMs === null) return { current: [] as HourlyRecord[], previous: [] as HourlyRecord[] }
        const currentStartMs = endMs - 23 * 36e5
        const previousEndMs = currentStartMs - 36e5
        const previousStartMs = previousEndMs - 23 * 36e5
        const current: HourlyRecord[] = []
        const previous: HourlyRecord[] = []
        for (const r of rows) {
          const ts = new Date(r.period).getTime()
          if (ts >= currentStartMs && ts <= endMs) current.push(r)
          else if (ts >= previousStartMs && ts <= previousEndMs) previous.push(r)
        }
        return { current, previous }
      }
      const rowsByLine = new Map<number, HourlyRecord[]>()
      for (const r of allHourlyData) {
        if (!rowsByLine.has(r.line_id)) rowsByLine.set(r.line_id, [])
        rowsByLine.get(r.line_id)!.push(r)
      }
      const last24hData: HourlyRecord[] = []
      const previous24hData: HourlyRecord[] = []
      for (const rows of rowsByLine.values()) {
        const win = window24(rows, maxTs(rows))
        last24hData.push(...win.current)
        previous24hData.push(...win.previous)
      }

      const currentEnd = new Date(physEndMs ?? dpdEndMs!)
      const currentStart = new Date(currentEnd.getTime() - 23 * 36e5)

      const lineNames: Record<number, string> = {}
      lines.forEach((l) => (lineNames[l.id] = l.name || `Лінія ${l.id}`))

      const lineMeta: Record<number, LineMeta> = {}
      lines.forEach((l) => (lineMeta[l.id] = physicalLineMeta(l, lineNames[l.id])))
      dpdReportLines.forEach((d) => (lineMeta[d.id] = dpdLineMeta(d)))

      const lumgNameById: Record<number, string> = {}
      lumgs.forEach((l) => (lumgNameById[l.id] = l.name))
      const lumgGroups: LumgGroup[] = branchLumgIds
        .map((lumgId) => ({
          lumgId,
          lumgName: lumgNameById[lumgId] || `ЛУМГ ${lumgId}`,
          lineIds: lines.filter((l) => lineToLumg[l.id] === lumgId).map((l) => l.id),
        }))
        .filter((g) => g.lineIds.length > 0)

      const currentTotal = OverviewCalculator.calculate24hTotal(last24hData, reportLineIds)
      const previousTotal = OverviewCalculator.calculate24hTotal(previous24hData, reportLineIds)
      const volumeComparison = OverviewCalculator.calculateComparison(currentTotal, previousTotal)
      const flowComparisons = OverviewCalculator.calculateLastHourFlow(allHourlyData, reportLineIds)
      const volumeComparisons = OverviewCalculator.calculate24hVolumeByLine(
        last24hData,
        previous24hData,
        reportLineIds,
      )
      const pressures = OverviewCalculator.getLastPressures(allHourlyData, reportLineIds, lines, paramsMap)

      const activeAnchorMs = physEndMs ?? dpdEndMs
      // Up to date means "not behind the anchor": a line whose last record is
      // newer than the anchor — a ДПД line that closed its hour first — is as
      // current as a line can be, and used to be counted as inactive.
      const activeLines = Object.values(pressures).filter(
        (p) =>
          activeAnchorMs !== null &&
          p.timestamp &&
          new Date(p.timestamp).getTime() > activeAnchorMs - 60_000,
      ).length

      return {
        totalVolume24h: currentTotal,
        volumeComparison,
        flowComparisons,
        volumeComparisons,
        pressures,
        lineNames,
        lineMeta,
        lumgGroups,
        activeLines,
        totalLines: reportLineIds.length,
        currentPeriod: { start: currentStart, end: currentEnd },
      }
    },
  })

  return { topology, ...query }
}
