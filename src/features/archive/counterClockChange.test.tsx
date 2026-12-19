/**
 * Alarm and intervention counters on the days the clocks change, through the
 * archive hook and an in-memory backend that compares wall-clock times the way
 * the archive endpoints do.
 */
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LineMeta } from '@/store/selectionStore'
import { fakeBackend } from '@/test/fakeBackend'
import { counterRange, useArchiveData } from './useArchiveData'

// The app's tsconfig has no node types; the tests do run on node.
declare const process: { env: Record<string, string | undefined> }
const ORIGINAL_TZ = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'Europe/Kyiv'
})
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ
  else process.env.TZ = ORIGINAL_TZ
})

const META: LineMeta = { kind: 'physical', name: 'Нитка', is_high_pressure: true }
let back: ReturnType<typeof fakeBackend>
beforeEach(() => {
  back = fakeBackend()
})
afterEach(() => vi.restoreAllMocks())

async function rows(type: 'daily' | 'hourly', fromDate: string, toDate: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const range = { fromDate, toDate }
  const { result } = renderHook(
    () => useArchiveData({ lineId: 1, meta: META, type, range, enabled: true }),
    { wrapper },
  )
  await waitFor(() => expect(result.current.data).toBeDefined())
  return result.current.data!
}
const byPeriod = (list: { period: string; sys_counts?: unknown }[]) =>
  Object.fromEntries(list.map((r) => [r.period.slice(0, 13), r.sys_counts]))

it('runs on the Kyiv clock', () => {
  expect(new Date(2026, 9, 25, 12).getTimezoneOffset()).toBe(-120)
})

describe('daily counters', () => {
  it('give the last night hours of the 23-hour day to that day', async () => {
    back.db.daily = ['2026-03-28', '2026-03-29'].map((period) => ({ line_id: 1, period }))
    // 02:59 and 06:59 belong to the 28th; 07:00 is the 29th.
    back.db.alarms = ['2026-03-29T02:59:00', '2026-03-29T06:59:59', '2026-03-29T07:00:00']
    expect(byPeriod(await rows('daily', '2026-03-28', '2026-03-29'))).toEqual({
      '2026-03-28': 2,
      '2026-03-29': 1,
    })
  })

  it('count both passes of the repeated autumn hour, in the right day', async () => {
    back.db.daily = ['2026-10-24', '2026-10-25'].map((period) => ({ line_id: 1, period }))
    back.db.alarms = [
      '2026-10-25T03:10:00',
      '2026-10-25T03:50:00',
      '2026-10-25T06:59:59',
      '2026-10-25T07:00:00',
    ]
    expect(byPeriod(await rows('daily', '2026-10-24', '2026-10-25'))).toEqual({
      '2026-10-24': 3,
      '2026-10-25': 1,
    })
  })

  it('ask for wall-clock bounds that no clock change moves', () => {
    expect(counterRange('daily', { fromDate: '2026-10-24', toDate: '2026-10-24' })).toEqual({
      from: '2026-10-24T07:00:00',
      to: '2026-10-25T06:59:59',
    })
    expect(counterRange('hourly', { fromDate: '2026-03-28', toDate: '2026-03-28' })).toEqual({
      from: '2026-03-28T07:00:00',
      to: '2026-03-29T06:59:59',
    })
  })
})

describe('hourly counters', () => {
  it('reach the last hour of the gas day, and not the first of the next', async () => {
    back.db.hourly = ['2026-10-25T03:00:00', '2026-10-25T06:00:00', '2026-10-25T07:00:00'].map(
      (period) => ({ line_id: 1, period }),
    )
    back.db.alarms = ['2026-10-25T03:05:00', '2026-10-25T03:55:00', '2026-10-25T06:30:00']
    // 07:00 is outside the gas day of the 24th and is not asked for.
    expect(byPeriod(await rows('hourly', '2026-10-24', '2026-10-24'))).toEqual({
      '2026-10-25T03': 2,
      '2026-10-25T06': 1,
    })
  })

  it('cover an explicit range up to the end of its last hour', async () => {
    back.db.hourly = ['2026-03-29T02:00:00', '2026-03-29T04:00:00'].map((period) => ({
      line_id: 1,
      period,
    }))
    back.db.alarms = ['2026-03-29T02:30:00', '2026-03-29T04:59:59']
    expect(byPeriod(await rows('hourly', '2026-03-29 02:00:00', '2026-03-29 04:00:00'))).toEqual({
      '2026-03-29T02': 1,
      '2026-03-29T04': 1,
    })
  })
})
