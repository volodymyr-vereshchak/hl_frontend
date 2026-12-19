import { columnTitle, resolveEditName, type ArchiveColumn } from '@/domain/archiveColumns'
import { isCounter } from '@/domain/counters'
import { formatEditValue } from '@/domain/valueConverter'
import {
  breakdownHeader,
  breakdownInsertAt,
  breakdownRow,
  buildEnterpriseBreakdown,
  enterprisePeriodKey,
  getEnterpriseFetchFn,
  type PeriodType,
} from '@/domain/enterpriseVolumes'
import { enterpriseDayWindow } from '@/domain/commercialDay'
import type { ArchiveRow } from '@/api/entities'
import type { ArchiveType } from '@/types'
import type { DateRange } from '@/store/selectionStore'
import { stamp, writeSheet } from '@/lib/xlsx'

/** A remark under the table, set off by an empty row. */
const noteRows = (note?: string): string[][] => (note ? [[], [note]] : [])

/**
 * A measured value as a cell. A missing one stays an empty cell, as the table
 * shows «—» for it: `Number(null)` and `Number('')` are 0, and a 0 in the file
 * would read as a measured zero. A real 0 stays 0.
 */
export function valueCell(key: string, raw: unknown): string | number | null {
  // A counter that could not be loaded: unknown, which is not the same as none.
  if (raw === null && isCounter(key)) return '—'
  if (raw == null || raw === '') return null
  const n = Number(raw)
  return isFinite(n) ? n : String(raw)
}

/** Export the current archive rows to an .xlsx file (SheetJS). */
export function exportArchiveToExcel(
  rows: ArchiveRow[],
  columns: ArchiveColumn[],
  type: ArchiveType,
  fileBase: string,
  note?: string,
) {
  const header = columns.map(columnTitle)
  const body = rows.map((row) =>
    columns.map((c) => {
      const raw = row[c.key]
      if (c.key === 'period') return String(raw ?? '')
      if (type === 'edit' && c.key === 'edit_name') {
        return resolveEditName(String(raw ?? ''), row.old_value, row.new_value)
      }
      if (type === 'edit' && (c.key === 'old_value' || c.key === 'new_value')) {
        return formatEditValue(raw == null ? null : Number(raw))
      }
      if (c.key === 'sys_name' || c.key === 'edit_name') return raw ?? ''
      return valueCell(c.key, raw)
    }),
  )
  void writeSheet(`${fileBase}_${stamp()}`, 'Archive', [header, ...body, ...noteRows(note)])
}

/**
 * Excel export with a per-enterprise breakdown: period, volume, net (line volume
 * − enterprises), the enterprise total, then the rest of the line's columns and
 * one column per enterprise, joined on the commercial period. Column order lives
 * in `breakdownHeader`/`breakdownRow` — see there for why net sits where it does.
 */
export async function exportWithEnterpriseBreakdown(
  rows: ArchiveRow[],
  columns: ArchiveColumn[],
  type: ArchiveType,
  fileBase: string,
  lineId: number,
  isVirtual: boolean,
  range: DateRange,
  note?: string,
) {
  const periodType: PeriodType = type === 'hourly' ? 'hourly' : 'daily'
  // Bare commercial days: the endpoint expands them itself (hourly → D 07:00 to
  // D+1 06:00). Exactly the window the on-screen overlay asks for — same helper,
  // so a file can never disagree with the table it was exported from.
  const win = enterpriseDayWindow(range.fromDate, range.toDate, periodType)

  // include_devices → per-enterprise columns.
  const records = await getEnterpriseFetchFn(isVirtual, { includeDevices: true })(
    [lineId],
    win.from,
    win.to,
    periodType,
  )

  const { names: enterpriseCols, byPeriod } = buildEnterpriseBreakdown(records, periodType)
  const insertAt = breakdownInsertAt(columns.map((c) => c.key))
  const header = breakdownHeader(columns.map(columnTitle), enterpriseCols, insertAt)

  const body = rows.map((row) => {
    const base = columns.map((c) => {
      const raw = row[c.key]
      if (c.key === 'period') return String(raw ?? '')
      return valueCell(c.key, raw)
    })
    const entry = byPeriod.get(enterprisePeriodKey(row.period, periodType))
    return breakdownRow(base, row.volume, enterpriseCols, entry, insertAt)
  })

  void writeSheet(`${fileBase}_${stamp()}`, 'Промисловість', [header, ...body, ...noteRows(note)])
}
