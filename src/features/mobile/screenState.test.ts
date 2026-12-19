import { describe, expect, it } from 'vitest'
import { ApiError } from '@/lib/apiClient'
import { receivedAt, screenState } from './screenState'

type Query = Parameters<typeof screenState>[0]
const query = (over: Partial<Query> = {}): Query => ({
  data: undefined,
  error: null,
  fetchStatus: 'idle',
  dataUpdatedAt: 0,
  errorUpdatedAt: 0,
  ...over,
})
const LOST = new ApiError('no connection', null, '/x')
const FAILED = new ApiError('boom', 500, '/x')
const fine = query({ data: 1, dataUpdatedAt: 100 })

describe('screenState', () => {
  it('waits while the first request runs', () => {
    expect(screenState(query({ fetchStatus: 'fetching' }), fine).body).toBe('loading')
  })

  it('tells a lost connection from a server error when there is nothing to show', () => {
    expect(screenState(query({ error: LOST }), fine).body).toBe('offline')
    expect(screenState(query({ error: FAILED }), fine)).toMatchObject({
      body: 'error',
      status: 500,
    })
  })

  it('does not wait for ever on a request the browser holds back offline', () => {
    expect(screenState(query({ fetchStatus: 'paused' }), fine).body).toBe('offline')
  })

  it('keeps old data on screen under a banner', () => {
    expect(screenState({ ...fine, error: LOST }, fine)).toMatchObject({
      body: 'data',
      banner: 'offline',
    })
    expect(screenState({ ...fine, error: FAILED }, fine)).toMatchObject({
      body: 'data',
      banner: 'error',
    })
  })

  it('believes the heartbeat only until newer data arrives', () => {
    const lostAt = (errorUpdatedAt: number) => query({ data: 1, error: LOST, errorUpdatedAt })
    expect(screenState(fine, lostAt(200)).banner).toBe('offline')
    expect(screenState(fine, lostAt(50)).banner).toBeNull()
  })
})

it('names the date of data received on another day', () => {
  const now = new Date(2026, 11, 16, 9, 0)
  expect(receivedAt(new Date(2026, 11, 16, 8, 5).getTime(), now)).toBe('08:05')
  expect(receivedAt(new Date(2026, 11, 15, 8, 5).getTime(), now)).toContain('15.12')
})
