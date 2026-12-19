/**
 * The time of the newest data this device has shown, kept between launches.
 *
 * The data itself lives in memory only, so after a restart without a
 * connection this one line is all that can still be said about it. The phone
 * interface writes it.
 */
const KEY = 'hlv-last-data-time'

const pad = (n: number) => String(n).padStart(2, '0')

/** 'DD.MM.YYYY HH:MM' of a local moment. */
export const fmtDateTime = (d: Date) =>
  `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`

export function rememberDataTime(d: Date): void {
  try {
    localStorage.setItem(KEY, fmtDateTime(d))
  } catch {
    // Blocked storage: the line is simply not shown.
  }
}

/** Ready to print, or null when nothing was ever shown on this device. */
export function lastDataTime(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}
