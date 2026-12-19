import { useQuery } from '@tanstack/react-query'
import {
  archiveDataApi,
  archiveDataVirtualApi,
  dpdLineApi,
  sysArchiveApi,
  editArchiveApi,
  paramArchiveApi,
  archiveCountsApi,
  type ArchiveRow,
  type CountRow,
} from '@/api/entities'
import { commercialDayOf, commercialEventRange, commercialHourlyRange } from '@/domain/commercialDay'
import { periodTotalKey } from '@/domain/counters'
import {
  convertPressureValue,
  isKnownUnit,
  normalizeUnit,
  PRESSURE_UNIT_DEFAULT,
  DP_UNIT_DEFAULT,
} from '@/domain/pressureUnits'
import type { ArchiveType } from '@/types'
import type { LineMeta, DateRange } from '@/store/selectionStore'

/**
 * Output pressure is not stored by the backend — it is derived like in the old
 * app: for low-pressure non-meter lines, P_out = P − dP (dP converted from its
 * own unit into the pressure unit before subtracting).
 */
function withOutputPressure(rows: ArchiveRow[], meta: LineMeta): ArchiveRow[] {
  if (meta.kind !== 'physical' || meta.is_high_pressure || meta.meter) return rows
  const pUnit = meta.pressure_unit || PRESSURE_UNIT_DEFAULT
  const dpUnit = meta.dp_unit || DP_UNIT_DEFAULT
  return rows.map((r) => {
    const p = Number(r.pressure)
    const dp = Number(r.w_volume_dp)
    if (!isFinite(p) || !isFinite(dp)) return r
    return { ...r, output_pressure: p - convertPressureValue(dp, dpUnit, pUnit) }
  })
}

/**
 * Every row's pressure in ONE unit — the one the view is set to.
 *
 * The archive does not hold one: a DPD row carries the unit its corrector
 * reported, and correctors of the same fleet report different ones. Twelve
 * devices even changed theirs mid-history, so a single period can hold both
 * (device 248: кгс/см² until 03.09, МПа after). Captioning such a table with
 * one unit and leaving the numbers alone — which is what this page did — shows
 * the same pressure as 1.0 and 0.10 in consecutive rows.
 *
 * A row that names no unit is read in `fallback`: for a physical line that is
 * the line's own setting, for a DPD line the unit the rest of its rows use.
 */
export function inOneUnit(
  rows: ArchiveRow[],
  target: string,
  fallback: string,
): ArchiveRow[] {
  if (!isKnownUnit(target)) return rows
  let changed = false
  const out = rows.map((r) => {
    const from = normalizeUnit(r.press_unit) ?? fallback
    if (!isKnownUnit(from)) return r
    // The label is rewritten even when the value needs no conversion: a row
    // that says «кгс/см3» is in кгс/см², and leaving the API's spelling on it
    // would hand the next reader the same puzzle.
    if (from === target && r.press_unit === target) return r
    const p = Number(r.pressure)
    const out = Number(r.output_pressure)
    changed = true
    return {
      ...r,
      pressure: isFinite(p) ? convertPressureValue(p, from, target) : r.pressure,
      output_pressure: isFinite(out)
        ? convertPressureValue(out, from, target)
        : r.output_pressure,
      press_unit: target,
    }
  })
  // Same array back when nothing needed converting: ArchiveTable is memoised
  // and says its props must stay referentially stable.
  return changed ? out : rows
}

/** The unit the newest row of the period names, if any names one. */
export function reportedUnit(rows: ArchiveRow[] | undefined): string | null {
  for (let i = (rows?.length ?? 0) - 1; i >= 0; i--) {
    const unit = normalizeUnit(rows![i].press_unit)
    if (unit) return unit
  }
  return null
}

interface ArchiveQuery {
  lineId: number | null
  meta: LineMeta | null
  type: ArchiveType
  range: DateRange
  enabled: boolean
  /** sys/edit only — event codes to keep. Empty = every code (see PageOptions). */
  typeIds?: number[]
}

/** Pickers emit 'YYYY-MM-DD' or 'YYYY-MM-DD HH:mm:ss'. */
const hasTime = (s: string) => /\d{2}:\d{2}/.test(s)
const toIso = (s: string) => s.replace(' ', 'T')
const dateOnly = (s: string) => s.slice(0, 10)

/**
 * Chronological order, oldest first. Endpoint ordering is not part of any
 * contract — it depends on the query plan and has been observed to come back
 * shuffled — so the table never relies on it. Rows without a period sink to the
 * end rather than scrambling the rest.
 */
function byPeriod(rows: ArchiveRow[]): ArchiveRow[] {
  return [...rows].sort((a, b) => {
    const x = a.period ? String(a.period) : ''
    const y = b.period ? String(b.period) : ''
    if (!x) return 1
    if (!y) return -1
    return x < y ? -1 : x > y ? 1 : 0
  })
}

/**
 * The span to count events over, so that the counters cover exactly the hours
 * of the rows they are put on. The endpoint compares moments, both ends
 * included, so a bare date would end at that day's midnight.
 */
export function counterRange(
  type: 'daily' | 'hourly',
  { fromDate, toDate }: DateRange,
): { from: string; to: string } {
  if (type === 'hourly' && (hasTime(fromDate) || hasTime(toDate))) {
    // The last row stands for its whole hour.
    const lastHour = hasTime(toDate) ? toIso(toDate).slice(0, 13) : `${toDate}T00`
    return { from: toIso(fromDate), to: `${lastHour}:59:59` }
  }
  return commercialEventRange(dateOnly(fromDate), dateOnly(toDate))
}

async function fetchArchive(
  lineId: number,
  meta: LineMeta,
  type: ArchiveType,
  range: DateRange,
  typeIds?: number[],
): Promise<ArchiveRow[]> {
  const ids = [lineId]
  const { fromDate, toDate } = range

  if (type === 'daily' || type === 'hourly') {
    // Hourly defaults to the commercial-day window (07:00 → next-day 06:00),
    // unless the user picked explicit times — then honour them verbatim.
    const win =
      type === 'hourly'
        ? hasTime(fromDate) || hasTime(toDate)
          ? { from: toIso(fromDate), to: toIso(toDate) }
          : commercialHourlyRange(fromDate, toDate)
        : { from: dateOnly(fromDate), to: dateOnly(toDate) }

    if (meta.kind === 'virtual') {
      return byPeriod(
        type === 'daily'
          ? await archiveDataVirtualApi.getDailyData(ids, win.from, win.to)
          : await archiveDataVirtualApi.getHourlyData(ids, win.from, win.to),
      )
    }
    if (meta.kind === 'dpd') {
      return byPeriod(
        type === 'daily'
          ? await dpdLineApi.getDailyData(ids, win.from, win.to)
          : await dpdLineApi.getHourlyData(ids, win.from, win.to),
      )
    }
    // Physical lines also carry intervention (И) and alarm (А) counters, which
    // come from separate endpoints and are merged onto each row by period.
    // Losing them must not lose the archive: a failed one is null, "unknown".
    const events = counterRange(type, range)
    const [physRows, editCounts, sysCounts] = await Promise.all([
      type === 'daily'
        ? archiveDataApi.getDailyData(ids, win.from, win.to)
        : archiveDataApi.getHourlyData(ids, win.from, win.to),
      archiveCountsApi.getEditCounts(ids, events.from, events.to).catch(() => null),
      archiveCountsApi.getSysCounts(ids, events.from, events.to).catch(() => null),
    ])
    const withCounts = mergeCounts(physRows, editCounts, sysCounts, type, lineId)
    return byPeriod(withOutputPressure(withCounts, meta))
  }

  // sys / edit / param — physical lines only.
  if (type === 'sys')
    return byPeriod(await sysArchiveApi.getData(ids, toIso(fromDate), toIso(toDate), typeIds))
  if (type === 'edit')
    return byPeriod(await editArchiveApi.getData(ids, toIso(fromDate), toIso(toDate), typeIds))
  // Parameters honour the date filter like every other archive. `to_date` is
  // pushed to the end of its day: the pickers here are date-only, and a bare
  // date means midnight, which would drop everything recorded on the last day.
  return byPeriod(
    (await paramArchiveApi.getParamsForLines(
      ids,
      toIso(fromDate),
      hasTime(toDate) ? toIso(toDate) : `${dateOnly(toDate)}T23:59:59`,
    )) as ArchiveRow[],
  )
}

/**
 * Bucket a counts row into the period key its archive row uses: for the daily
 * archive that is the COMMERCIAL day (hours before the contract hour belong to
 * the previous day); for hourly it is the raw hour period.
 */
function countKey(row: CountRow, type: ArchiveType): string | null {
  const raw = row.period || row.hour_group
  if (!raw) return null
  const d = new Date(raw)
  if (isNaN(d.getTime())) return null
  if (type === 'hourly') return String(raw)
  const pad = (n: number) => String(n).padStart(2, '0')
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  return commercialDayOf(date, d.getHours())
}

/**
 * Merge И/А counters onto archive rows, summing per (line, period); null stays
 * unknown. Every row also gets the totals of the period, for the footer: they
 * include the events of days and hours without a record.
 */
function mergeCounts(
  rows: ArchiveRow[],
  editCounts: CountRow[] | null,
  sysCounts: CountRow[] | null,
  type: ArchiveType,
  lineId: number,
): ArchiveRow[] {
  const bucket = (list: CountRow[] | null) => {
    if (!list) return null
    const map = new Map<string, number>()
    for (const c of list) {
      const key = countKey(c, type)
      if (!key) continue
      const id = c.line_id ?? lineId
      const k = `${id}_${key}`
      map.set(k, (map.get(k) ?? 0) + (c.record_count ?? 0))
    }
    return map
  }
  const total = (list: CountRow[] | null) =>
    list && list.reduce((n, c) => n + (c.record_count ?? 0), 0)
  const totals = {
    [periodTotalKey('edit_counts')]: total(editCounts),
    [periodTotalKey('sys_counts')]: total(sysCounts),
  }
  const edits = bucket(editCounts)
  const alarms = bucket(sysCounts)

  return rows.map((r) => {
    const id = r.line_id ?? lineId
    // Archive periods may carry a time part the counters' key does not.
    const key = type === 'hourly' ? String(r.period) : String(r.period).slice(0, 10)
    const k = `${id}_${key}`
    return {
      ...r,
      edit_counts: edits ? (edits.get(k) ?? 0) : null,
      sys_counts: alarms ? (alarms.get(k) ?? 0) : null,
      ...totals,
    }
  })
}

/** sys/edit are server-paginated; everything else loads the full range. */
export const isPagedArchive = (type: ArchiveType) => type === 'sys' || type === 'edit'

export function useArchiveData({ lineId, meta, type, range, enabled }: ArchiveQuery) {
  return useQuery({
    queryKey: [
      'archive',
      type,
      lineId,
      meta?.kind,
      range.fromDate,
      range.toDate,
      // The output pressure is computed with these while fetching, so rows
      // loaded under an outdated description of the line must not be reused.
      meta?.meter,
      meta?.is_high_pressure,
      meta?.pressure_unit,
      meta?.dp_unit,
    ],
    enabled: enabled && lineId != null && meta != null && !isPagedArchive(type),
    queryFn: () => fetchArchive(lineId!, meta!, type, range),
  })
}

/**
 * Options for the sys/edit type filter: which event codes this period holds,
 * with their counts.
 *
 * Not derived from the loaded rows — those are ONE PAGE, so a filter built
 * from them would offer whatever happened to be on screen and lose options as
 * the reader paged. Deliberately keyed WITHOUT the current selection, so
 * picking a code does not shrink the list it was picked from.
 */
export function useArchiveTypeOptions({ lineId, type, range, enabled }: ArchiveQuery) {
  return useQuery({
    queryKey: ['archive-types', type, lineId, range.fromDate, range.toDate],
    enabled: enabled && lineId != null && isPagedArchive(type),
    // Keeps the filter button populated while a new period loads.
    placeholderData: (prev) => prev,
    queryFn: () => {
      const ids = [lineId!]
      const from = toIso(range.fromDate)
      const to = toIso(range.toDate)
      return type === 'sys'
        ? sysArchiveApi.getTypeCounts(ids, from, to)
        : editArchiveApi.getTypeCounts(ids, from, to)
    },
  })
}

interface PagedQuery extends ArchiveQuery {
  page: number
  pageSize: number
}

/** Server-paginated sys/edit page — returns { total, items }. */
export function useArchivePage({
  lineId,
  meta,
  type,
  range,
  enabled,
  typeIds,
  page,
  pageSize,
}: PagedQuery) {
  return useQuery({
    queryKey: [
      'archive-page',
      type,
      lineId,
      range.fromDate,
      range.toDate,
      // Sorted: the filter is a set, and the order the boxes were ticked in
      // must not split the cache into two entries for the same result.
      [...(typeIds ?? [])].sort((a, b) => a - b).join(','),
      page,
      pageSize,
    ],
    enabled: enabled && lineId != null && meta != null && isPagedArchive(type),
    placeholderData: (prev) => prev,
    queryFn: () => {
      const opts = { skip: (page - 1) * pageSize, limit: pageSize, typeIds }
      const ids = [lineId!]
      const from = toIso(range.fromDate)
      const to = toIso(range.toDate)
      return type === 'sys'
        ? sysArchiveApi.getPaged(ids, from, to, opts)
        : editArchiveApi.getPaged(ids, from, to, opts)
    },
  })
}

/**
 * Full sys/edit dataset, fetched on demand for Excel export.
 *
 * Takes the same type filter as the table: the export is the report on screen
 * over the whole period, not a different one.
 */
export async function fetchFullArchive(
  lineId: number,
  type: ArchiveType,
  range: DateRange,
  typeIds?: number[],
): Promise<ArchiveRow[]> {
  const ids = [lineId]
  const from = toIso(range.fromDate)
  const to = toIso(range.toDate)
  return byPeriod(
    type === 'sys'
      ? await sysArchiveApi.getData(ids, from, to, typeIds)
      : await editArchiveApi.getData(ids, from, to, typeIds),
  )
}
