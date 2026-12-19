/** How far a line's data is behind the rest of its branch. */

/**
 * Behind the rest of the branch, not merely different from it. A ДПД line
 * polled over GSM often closes its hour before the hostlib files arrive and
 * is then an hour AHEAD of the physical lines the reference comes from —
 * that is data arriving early, and marking it red said the opposite.
 */
export function lineLagMs(
  referenceTime: Date | undefined,
  timestamp: Date | undefined,
): number {
  if (!referenceTime || !timestamp) return 0
  return Math.max(0, new Date(referenceTime).getTime() - new Date(timestamp).getTime())
}

/** A line is stale once it is more than a minute behind. */
export const isStaleLag = (lagMs: number) => lagMs > 60_000

/**
 * Lag as "3 год" / "2 дн 3 год". The archive is hourly, so a line can only ever
 * be behind by whole hours — minutes would be noise.
 */
export function fmtLag(ms: number, t: (k: string) => string): string {
  const totalH = Math.max(1, Math.round(ms / 3_600_000))
  const d = Math.floor(totalH / 24)
  const h = totalH % 24
  if (d === 0) return `${h} ${t('unitHourShort')}`
  if (h === 0) return `${d} ${t('unitDayShort')}`
  return `${d} ${t('unitDayShort')} ${h} ${t('unitHourShort')}`
}
