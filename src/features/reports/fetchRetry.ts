/**
 * Retry policy for the fetches of the trends report: the archive of every
 * line kind and the industry (enterprise) stream.
 *
 * They fail now and then for reasons that pass on their own (a busy branch
 * lock, a dropped connection, a proxy timeout). Swallowing the failure showed
 * trends with part of the data missing and no word about it, so users re-ran
 * the report until it "worked". Now each fetch is tried a few times with a
 * short pause, and only then given up on — loudly.
 */
import { ApiError } from '@/lib/apiClient'

/** Pauses between attempts; attempts in total = pauses + 1. */
export const RETRY_PAUSES_MS: readonly number[] = [2000, 5000]

/**
 * A failure another attempt cannot fix: the server refused the request itself
 * (4xx — a bad range, no rights, a lost session). Asking again only makes the
 * user wait for the same answer.
 */
export function isDeterministicFailure(e: unknown): boolean {
  return e instanceof ApiError && e.status != null && e.status >= 400 && e.status < 500
}

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('Aborted', 'AbortError')
}

/** setTimeout as a promise that rejects as soon as `signal` fires. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal))
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError(signal!))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export interface RetryOptions {
  /** Called with the attempt number (1-based) and the total — BEFORE the
   *  pause that precedes it, so the screen says what it is waiting for. */
  onAttempt?: (attempt: number, total: number) => void
  /** Stops before the next pause or attempt; a running pause rejects at once. */
  signal?: AbortSignal
  /** Whether a failure is worth another attempt. Default: anything but a 4xx. */
  shouldRetry?: (e: unknown) => boolean
}

/**
 * Run `fn` until it resolves, at most `pausesMs.length + 1` times. Rejects
 * with the last error once every attempt has failed, at once on a failure
 * `shouldRetry` turns down, and with the abort reason once `signal` fires.
 */
export async function withRetries<T>(
  fn: (attempt: number) => Promise<T>,
  pausesMs: readonly number[],
  { onAttempt, signal, shouldRetry = (e) => !isDeterministicFailure(e) }: RetryOptions = {},
): Promise<T> {
  const total = pausesMs.length + 1
  for (let attempt = 1; ; attempt++) {
    if (signal?.aborted) throw abortError(signal)
    onAttempt?.(attempt, total)
    if (attempt > 1) await sleep(pausesMs[attempt - 2], signal)
    try {
      return await fn(attempt)
    } catch (e) {
      if (signal?.aborted) throw abortError(signal)
      if (attempt >= total || !shouldRetry(e)) throw e
    }
  }
}
