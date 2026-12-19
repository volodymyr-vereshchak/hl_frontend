import { getArchiveColumns } from '@/domain/archiveColumns'
import type { PeriodKind } from '@/domain/gasPeriod'
import { hasOutputPressure } from '@/domain/lineMeta'
import { DP_UNIT_DEFAULT, PRESSURE_UNIT_DEFAULT } from '@/domain/pressureUnits'
import type { LineMeta } from '@/store/selectionStore'

export interface MobileColumn {
  key: string
  label: string
  /** For the table header and the chart chips, where the name does not fit. */
  short: string
  unit: string
  digits: number
  summable: boolean
}

const COUNTERS = ['edit_counts', 'sys_counts']

/**
 * The value columns of a line, out of the desktop's own column list — so a
 * line shows the same set on both. The desktop writes the unit into most
 * labels; here it goes on a line of its own.
 *
 * `meta.pressure_unit` must already be the unit the rows were converted to.
 */
export function mobileColumns(
  meta: LineMeta,
  kind: PeriodKind,
  t: (key: string) => string,
): MobileColumn[] {
  const dpUnit = meta.dp_unit || DP_UNIT_DEFAULT
  const specs = getArchiveColumns({
    archiveType: kind,
    isVirtualLine: meta.kind === 'virtual',
    isDpdLine: meta.kind === 'dpd',
    lineUnits: meta,
    showOutputPressure: hasOutputPressure(meta),
    pressureUnit: meta.pressure_unit || PRESSURE_UNIT_DEFAULT,
    dpUnit,
    t,
  })
  return specs
    .filter((s) => s.key !== 'period' && !COUNTERS.includes(s.key))
    .map((s) => {
      const base = { key: s.key, digits: 2, summable: !!s.isSummable, unit: s.unit ?? '' }
      switch (s.key) {
        case 'volume':
          return { ...base, label: s.label, short: s.label, unit: t('volumeUnit') }
        case 'w_volume_dp':
          return meta.meter
            ? {
                ...base,
                label: t('workingVolume'),
                short: t('workingVolume'),
                unit: t('volumeUnit'),
              }
            : {
                ...base,
                label: t('differentialPressure'),
                short: t('differentialPressureShort'),
                unit: dpUnit,
              }
        case 'temperature':
          return { ...base, label: s.label, short: t('mTempShort'), unit: '°C' }
        case 'density':
          return { ...base, label: s.label, short: s.label, digits: 4 }
        default:
          return { ...base, label: s.label, short: s.label }
      }
    })
}

/** Only physical lines carry the alarm and intervention counters. */
export const hasCounters = (meta: LineMeta) => meta.kind === 'physical'

/** Columns the user may put into the table's fourth place. */
export const extraColumns = (columns: MobileColumn[]) =>
  columns.filter((c) => c.key !== 'volume' && c.key !== 'pressure')

/** Decimals of a value in the narrow table; the row sheet shows all of them. */
export function tableDigits(column: MobileColumn, value: unknown): number {
  if (column.key === 'density') return 4
  if (column.key === 'temperature') return 1
  return Math.abs(Number(value)) >= 1000 ? 0 : 2
}
