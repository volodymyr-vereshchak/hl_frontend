import type { LineMeta } from '@/store/selectionStore'
import type { DpdLine, Line } from '@/types'

/** What the archives need to know about a line, out of its topology record. */
export const physicalLineMeta = (l: Line, name: string): LineMeta => ({
  kind: 'physical',
  name,
  meter: l.meter,
  is_high_pressure: l.is_high_pressure,
  pressure_unit: l.pressure_unit,
  dp_unit: l.dp_unit,
})

export const dpdLineMeta = (d: DpdLine): LineMeta => ({
  kind: 'dpd',
  name: d.name,
  pressure_unit: d.pressure_unit,
})

/** Low-pressure orifice lines: the delivered pressure is P − dP, not P. */
export const hasOutputPressure = (meta: LineMeta): boolean =>
  meta.kind === 'physical' && !meta.is_high_pressure && !meta.meter
