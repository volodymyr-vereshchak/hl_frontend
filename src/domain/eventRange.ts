/**
 * The span of a phone list of alarms or changes: whole gas days, or one or
 * more hours, as the address names it. 'YYYY-MM-DD' is a gas day,
 * 'YYYY-MM-DDTHH' an hour; both ends are included and of the same kind.
 */
import { addDays, commercialHourlyRange } from './commercialDay'
import type { GasPeriod, PeriodKind } from './gasPeriod'
import { gasDayOfHour, periodKey } from './missingPeriods'

export interface EventSpan {
  from: string
  to: string
  /** The archive whose counters cover the same span. */
  kind: PeriodKind
}

const SPAN_END = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}))?$/

/** Which archive a key belongs to, or null for anything that is not a key. */
function kindOf(key: string | null): PeriodKind | null {
  const m = key ? SPAN_END.exec(key) : null
  if (!m || addDays(m[1], 0) !== m[1]) return null
  if (m[2] == null) return 'daily'
  return Number(m[2]) < 24 ? 'hourly' : null
}

export function parseEventSpan(params: URLSearchParams): EventSpan | null {
  const from = params.get('from')
  const to = params.get('to') ?? from
  const kind = kindOf(from)
  if (!from || !to || !kind || kindOf(to) !== kind) return null
  return from <= to ? { from, to, kind } : { from: to, to: from, kind }
}

/** The span as the archives write theirs, for `counterRange`. */
export const eventDateRange = ({ from, to, kind }: EventSpan) =>
  kind === 'daily'
    ? { fromDate: from, toDate: to }
    : { fromDate: `${from}:00:00`, toDate: `${to}:00:00` }

/** The hours of whole gas days: the span of an hourly archive. */
export function hoursOfDays({ from, to }: GasPeriod): EventSpan {
  const win = commercialHourlyRange(from, to)
  return { from: periodKey(win.from, 'hourly'), to: periodKey(win.to, 'hourly'), kind: 'hourly' }
}

/** The gas days a span touches, whole or not. */
export const gasDaysOfSpan = (span: EventSpan): GasPeriod => ({
  from: span.kind === 'daily' ? span.from : gasDayOfHour(span.from),
  to: gasDayOfSpan(span),
})

/** The gas days a span consists of, or null when it cuts through one. */
export function wholeDaysOfSpan(span: EventSpan): GasPeriod | null {
  const days = gasDaysOfSpan(span)
  if (span.kind === 'daily') return days
  const hours = hoursOfDays(days)
  return hours.from === span.from && hours.to === span.to ? days : null
}

/** The gas day a span ends in. */
const gasDayOfSpan = ({ to, kind }: EventSpan) => (kind === 'daily' ? to : gasDayOfHour(to))
