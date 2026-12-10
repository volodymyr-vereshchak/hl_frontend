import { afterEach, describe, expect, it, vi } from 'vitest'
import { getEnterpriseFetchFn } from './enterpriseVolumes'

/*
 * What a failing industry stream does to its caller. The trends report counts
 * a resolved promise as "industry loaded" — so a stream that failed partway
 * must REJECT, never resolve with whatever it had read by then.
 */

const api = vi.hoisted(() => ({ resolveBaseUrl: () => '/api', get: vi.fn() }))
vi.mock('@/lib/apiClient', () => ({ api }))

const enc = new TextEncoder()
const record = { line_id: 1, period: '2026-11-01', total_volume: 5 }

/** A stream response: the given NDJSON lines, then optionally a dropped connection. */
function streamResponse(lines: unknown[], { breakAfter = false } = {}) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const l of lines) controller.enqueue(enc.encode(`${JSON.stringify(l)}\n`))
      if (breakAfter) controller.error(new TypeError('network error'))
      else controller.close()
    },
  })
  return new Response(body, { status: 200 })
}

const fetchEnterprise = () => getEnterpriseFetchFn(true)([1], '2026-11-01', '2026-11-02', 'daily')

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('getEnterpriseFetchFn over the stream', () => {
  it('resolves with the result event', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        streamResponse([
          { type: 'status', phase: 'waiting' },
          { type: 'result', data: [record] },
        ]),
      ),
    )
    await expect(fetchEnterprise()).resolves.toEqual([record])
    expect(api.get).not.toHaveBeenCalled()
  })

  it('rejects on an in-band error event, without falling back to the GET', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        streamResponse([
          { type: 'progress', done: 1, total: 4 },
          { type: 'error', detail: 'DPD недоступний' },
        ]),
      ),
    )
    await expect(fetchEnterprise()).rejects.toThrow('DPD недоступний')
    expect(api.get).not.toHaveBeenCalled()
  })

  it('rejects when the connection breaks midway', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          streamResponse([{ type: 'progress', done: 1, total: 4 }], { breakAfter: true }),
        ),
    )
    await expect(fetchEnterprise()).rejects.toThrow()
    expect(api.get).not.toHaveBeenCalled()
  })

  it('a stream that ends without a result falls back to the full GET, never to nothing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(streamResponse([{ type: 'progress', done: 1, total: 4 }])),
    )
    api.get.mockResolvedValue([record])
    await expect(fetchEnterprise()).resolves.toEqual([record])
    expect(api.get).toHaveBeenCalledWith(
      '/enterprise/volumes_virtual/',
      expect.objectContaining({ line_id: [1] }),
    )
  })

  it('rejects when the fallback GET fails too', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 502 })))
    api.get.mockRejectedValue(new Error('HTTP 502'))
    await expect(fetchEnterprise()).rejects.toThrow('HTTP 502')
  })

  it('passes the signal to the stream, and starts no fallback GET once aborted', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn(async () => {
      controller.abort()
      return new Response('', { status: 502 })
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      getEnterpriseFetchFn(true)(
        [1],
        '2026-11-01',
        '2026-11-02',
        'daily',
        undefined,
        controller.signal,
      ),
    ).rejects.toThrow()
    expect((fetchMock.mock.calls[0] as unknown[])[1]).toMatchObject({ signal: controller.signal })
    expect(api.get).not.toHaveBeenCalled()
  })
})
