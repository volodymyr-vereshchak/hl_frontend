import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/apiClient'
import { archiveDataApi } from './entities'

afterEach(() => vi.restoreAllMocks())

describe('getHourlyDataLast24h', () => {
  it('passes a lost connection on instead of answering "no rows"', async () => {
    const lost = new ApiError('no connection', null, '/hourly_last_period/')
    vi.spyOn(archiveDataApi, 'getLastPeriod').mockRejectedValue(lost)
    await expect(archiveDataApi.getHourlyDataLast24h([1])).rejects.toBe(lost)
  })

  it('passes on a failure of the rows themselves', async () => {
    const failed = new ApiError('boom', 500, '/hourly')
    vi.spyOn(archiveDataApi, 'getLastPeriod').mockResolvedValue(new Date('2026-12-16T10:00:00'))
    vi.spyOn(archiveDataApi, 'getHourlyData').mockRejectedValue(failed)
    await expect(archiveDataApi.getHourlyDataLast24h([1])).rejects.toBe(failed)
  })

  it('still answers an empty list when the server has no rows', async () => {
    vi.spyOn(archiveDataApi, 'getLastPeriod').mockResolvedValue(null)
    vi.spyOn(archiveDataApi, 'getHourlyData').mockResolvedValue([])
    await expect(archiveDataApi.getHourlyDataLast24h([1])).resolves.toEqual([])
  })
})
