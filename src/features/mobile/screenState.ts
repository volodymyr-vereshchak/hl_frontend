import type { UseQueryResult } from '@tanstack/react-query'
import { ApiError, isConnectionError } from '@/lib/apiClient'
import { fmtDateTime } from '@/lib/lastDataTime'

/** What of a query the screens decide by. */
type QueryLike = Pick<
  UseQueryResult<unknown>,
  'data' | 'error' | 'fetchStatus' | 'dataUpdatedAt' | 'errorUpdatedAt'
>

export interface ScreenState {
  /** What fills the screen. */
  body: 'data' | 'loading' | 'offline' | 'error'
  /** What is said above data that stays on screen. */
  banner: 'offline' | 'error' | null
  /** HTTP status of the failure, where there was an answer. */
  status: number | null
}

/**
 * No answer from the server. React Query does not even try while the phone
 * reports no network, so a paused query counts too.
 */
const isOffline = (q: QueryLike) => isConnectionError(q.error) || q.fetchStatus === 'paused'

/**
 * Picks the state of a screen from its main query and from the once-a-minute
 * `hourly-last-period` one, which notices a lost connection before anything
 * else is asked for.
 */
export function screenState(main: QueryLike, heartbeat: QueryLike): ScreenState {
  const status = main.error instanceof ApiError ? main.error.status : null
  if (main.data === undefined) {
    if (isOffline(main)) return { body: 'offline', banner: null, status: null }
    return { body: main.error ? 'error' : 'loading', banner: null, status }
  }
  // An old failure of the heartbeat says nothing once newer data has arrived.
  const heartbeatLost =
    heartbeat.fetchStatus === 'paused' ||
    (isOffline(heartbeat) && heartbeat.errorUpdatedAt > main.dataUpdatedAt)
  if (isOffline(main) || heartbeatLost) return { body: 'data', banner: 'offline', status: null }
  return { body: 'data', banner: main.error ? 'error' : null, status }
}

/** When the data on screen was received: 'HH:MM', with the date if not today. */
export function receivedAt(ms: number, now = new Date()): string {
  const d = new Date(ms)
  const text = fmtDateTime(d)
  return d.toDateString() === now.toDateString() ? text.slice(-5) : text
}
