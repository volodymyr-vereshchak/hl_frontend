import type { WeatherAuto } from '@/api/weather'

/** Scheduled attempts per daily cycle (backend/services/weather_refresh.py). */
export const AUTO_MAX_ATTEMPTS = 3

type T = (key: string) => string

/**
 * The words around a failed or retrying server run: the headline of a failure
 * (with when the next attempt or run comes) and the badge of a retry going
 * on. `when` formats a server stamp (a past one reads "soon").
 * null fields = nothing to say; an older server without `trigger` gets the
 * plain retry line.
 */
export function describeAutoStatus(
  st: Pick<WeatherAuto, 'status' | 'trigger' | 'failed_attempts' | 'next_retry_at' | 'next_run_at'>,
  t: T,
  when: (iso: string) => string,
): { failure: string | null; running: string | null } {
  const n = st.failed_attempts ?? 0
  const fill = (key: string, vars: Record<string, string | number>) =>
    Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), t(key))
  const max = AUTO_MAX_ATTEMPTS

  let running: string | null = null
  if (st.status === 'running' && st.trigger === 'auto' && n > 0) {
    running = fill('weatherAutoRetryRunning', { n: Math.min(n + 1, max), max })
  }

  let failure: string | null = null
  if (st.status === 'error') {
    const nextRun = st.next_run_at ? when(st.next_run_at) : '—'
    const retry = st.next_retry_at ? when(st.next_retry_at) : null
    if (st.trigger === 'manual') {
      // A failed manual run keeps the scheduled counter, so a retry of the
      // schedule may still be pending.
      failure = `${t('weatherAutoManualFailed')} · ${
        retry
          ? fill('weatherAutoNextRetryScheduled', { time: retry })
          : fill('weatherAutoNextScheduled', { time: nextRun })
      }`
    } else if (st.trigger === 'auto' && n > 0) {
      const parts = [fill('weatherAutoAttemptFailed', { n: Math.min(n, max), max })]
      if (retry) parts.push(fill('weatherAutoNextRetryAt', { time: retry }))
      else if (n >= max) parts.push(fill('weatherAutoAttemptsExhausted', { time: nextRun }))
      failure = parts.join(' · ')
    } else if (retry) {
      failure = fill('weatherAutoNextRetryAt', { time: retry })
    }
  }
  return { failure, running }
}
