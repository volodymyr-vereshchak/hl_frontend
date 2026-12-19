/**
 * What the archive charts draw: the series of each kind of line, their
 * colours and axes, and the colours of the grid. Shared by the desktop chart
 * and the phone one, so the two never disagree on what a colour means.
 */
import { DP_UNIT_DEFAULT, PRESSURE_UNIT_DEFAULT } from '@/domain/pressureUnits'
import type { LineMeta } from '@/store/selectionStore'
import type { ArchiveType } from '@/types'

export interface Series {
  key: string
  label: string
  color: string
  axis: 'left' | 'right'
}

// Series definitions ported from InteractiveChart.getChartColumns (colors kept).
export function getSeries(type: ArchiveType, meta: LineMeta, t: (k: string) => string): Series[] {
  const pUnit = meta.pressure_unit || PRESSURE_UNIT_DEFAULT
  const dpUnit = meta.dp_unit || DP_UNIT_DEFAULT
  const wLabel = meta.meter
    ? `${t('workingVolume')}, ${t('volumeUnit')}`
    : `${t('differentialPressure')}, ${dpUnit}`

  if (type === 'daily' || type === 'hourly') {
    if (meta.kind === 'virtual') {
      return [{ key: 'volume', label: t('volumeLabel'), color: '#7b6cf0', axis: 'left' }]
    }
    if (meta.kind === 'dpd') {
      return [
        { key: 'volume', label: t('volumeLabel'), color: '#7b6cf0', axis: 'left' },
        { key: 'pressure', label: `${t('pressureLabel')}, ${pUnit}`, color: '#f0b429', axis: 'right' },
        { key: 'temperature', label: t('temperatureLabel'), color: '#f97316', axis: 'right' },
      ]
    }
    const showOutput = !meta.is_high_pressure && !meta.meter
    return [
      { key: 'volume', label: t('volumeLabel'), color: '#7b6cf0', axis: 'left' },
      { key: 'w_volume_dp', label: wLabel, color: '#2fb37f', axis: 'left' },
      { key: 'pressure', label: `${t('pressureLabel')}, ${pUnit}`, color: '#f0b429', axis: 'right' },
      ...(showOutput
        ? [{ key: 'output_pressure', label: `${t('outputPressure')}, ${pUnit}`, color: '#e6407a', axis: 'right' as const }]
        : []),
      { key: 'temperature', label: t('temperatureLabel'), color: '#f97316', axis: 'right' },
    ]
  }
  if (type === 'param') {
    return [
      { key: 'density', label: t('densityLabel'), color: '#7b6cf0', axis: 'left' },
      { key: 'co2', label: t('co2Label'), color: '#2fb37f', axis: 'left' },
      { key: 'n2', label: t('n2Label'), color: '#f0b429', axis: 'left' },
      { key: 'max_p', label: t('maxPressureLabel'), color: '#f97316', axis: 'left' },
      { key: 'min_p', label: t('minPressureLabel'), color: '#22c55e', axis: 'left' },
      { key: 'max_t', label: t('maxTemperatureLabel'), color: '#ef4444', axis: 'left' },
      { key: 'min_t', label: t('minTemperatureLabel'), color: '#3b82f6', axis: 'left' },
    ]
  }
  if (type === 'sys') return [{ key: 'volume', label: t('value'), color: '#7b6cf0', axis: 'left' }]
  if (type === 'edit') {
    return [
      { key: 'old_value', label: t('oldValueLabel'), color: '#7b6cf0', axis: 'left' },
      { key: 'new_value', label: t('newValueLabel'), color: '#2fb37f', axis: 'left' },
    ]
  }
  return []
}

/** Grid and axis colours of a chart in either theme. */
export function chartColors(dark: boolean) {
  return {
    grid: dark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.14)',
    gridStrong: dark ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.28)',
    axis: dark ? '#9aa7ad' : '#5a6b75',
  }
}
