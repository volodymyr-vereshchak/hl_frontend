import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/apiClient'
import { ENTERPRISE_RETRY_PAUSES_MS, isDeterministicFailure, withRetries } from './enterpriseRetry'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** Settle the promise into an inspectable state without awaiting it. */
function track<T>(p: Promise<T>) {
  const state: { done: boolean; value?: T; error?: unknown } = { done: false }
  p.then(
    (value) => Object.assign(state, { done: true, value }),
    (error) => Object.assign(state, { done: true, error }),
  )
  return state
}

describe('withRetries', () => {
  it('is three attempts in total for the industry fetch: pauses of 2 s and 5 s', () => {
    expect(ENTERPRISE_RETRY_PAUSES_MS).toEqual([2000, 5000])
  })

  it('waits 2000 ms before the 2nd attempt, 5000 ms more before the 3rd, none after it', async () => {
    let n = 0
    const fn = vi.fn(() => Promise.reject(new Error(`fail ${++n}`)))
    const attempts: string[] = []
    const state = track(
      withRetries(fn, ENTERPRISE_RETRY_PAUSES_MS, {
        onAttempt: (a, total) => attempts.push(`${a}/${total}`),
      }),
    )

    await vi.advanceTimersByTimeAsync(0)
    expect(fn).toHaveBeenCalledTimes(1)
    // The next attempt is announced before its pause, not after.
    expect(attempts).toEqual(['1/3', '2/3'])

    await vi.advanceTimersByTimeAsync(1999)
    expect(fn).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fn).toHaveBeenCalledTimes(2)
    expect(attempts).toEqual(['1/3', '2/3', '3/3'])

    await vi.advanceTimersByTimeAsync(4999)
    expect(fn).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(fn).toHaveBeenCalledTimes(3)

    // Rejected right after the 3rd failure — no trailing pause.
    expect(state.done).toBe(true)
    expect((state.error as Error).message).toBe('fail 3')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops at the first success', async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error('once')).mockResolvedValueOnce('ok')
    const state = track(withRetries(fn, [2000, 5000]))
    await vi.advanceTimersByTimeAsync(2000)
    expect(state).toMatchObject({ done: true, value: 'ok' })
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('an abort during the pause rejects at once and makes no further attempt', async () => {
    const controller = new AbortController()
    const fn = vi.fn(() => Promise.reject(new Error('fail')))
    const state = track(withRetries(fn, [2000, 5000], { signal: controller.signal }))
    await vi.advanceTimersByTimeAsync(500)
    controller.abort()
    await vi.advanceTimersByTimeAsync(0)
    expect(state.done).toBe(true)
    expect((state.error as Error).name).toBe('AbortError')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('an abort during an attempt makes no further attempt', async () => {
    const controller = new AbortController()
    const fn = vi.fn(() => {
      controller.abort()
      return Promise.reject(new Error('stream aborted'))
    })
    const state = track(withRetries(fn, [2000, 5000], { signal: controller.signal }))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fn).toHaveBeenCalledTimes(1)
    expect((state.error as Error).name).toBe('AbortError')
  })

  it('a 4xx is not retried; 5xx and errors without a status are', async () => {
    const bad = vi.fn(() => Promise.reject(new ApiError('Невірний період', 400)))
    const state = track(withRetries(bad, [2000, 5000]))
    await vi.advanceTimersByTimeAsync(0)
    expect(state.done).toBe(true)
    expect(bad).toHaveBeenCalledTimes(1)

    expect(isDeterministicFailure(new ApiError('x', 403))).toBe(true)
    expect(isDeterministicFailure(new ApiError('x', 502))).toBe(false)
    expect(isDeterministicFailure(new ApiError('timeout', null))).toBe(false)
    expect(isDeterministicFailure(new Error('DPD недоступний'))).toBe(false)
  })
})
