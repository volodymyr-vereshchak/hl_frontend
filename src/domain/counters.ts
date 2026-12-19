/**
 * Counters of interventions (И) and alarms (А) on an archive row.
 *
 * They come from requests of their own. When one of those fails the rows are
 * still shown, and its counter is null — unknown, which is not the same as 0.
 */
import type { ArchiveRow } from '@/api/entities'

const COUNTER_KEYS: readonly string[] = ['edit_counts', 'sys_counts']

export const isCounter = (key: string) => COUNTER_KEYS.includes(key)

/**
 * The field in which every row carries the count of the whole period asked for.
 * The counters of the rows do not add up to it: an event of a day or an hour
 * that has no record is on no row.
 */
export const periodTotalKey = (counter: string) => `${counter}_total`

/**
 * All events of the period behind a counter column; null when they could not be
 * counted, undefined when the rows carry no such total.
 */
export const periodTotal = (
  rows: readonly ArchiveRow[],
  counter: string,
): number | null | undefined => {
  const total = rows[0]?.[periodTotalKey(counter)]
  return total == null ? (total as null | undefined) : Number(total)
}

/** Whether a counter could not be loaded. Lines without counters have no such field. */
export const countersUnknown = (rows: readonly ArchiveRow[] | undefined): boolean =>
  !!rows?.some((r) => r.edit_counts === null || r.sys_counts === null)
