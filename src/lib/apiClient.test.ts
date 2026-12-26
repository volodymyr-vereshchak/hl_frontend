import { afterEach, describe, it, expect, vi } from 'vitest'
import { api, formatDetail, setSessionHandlers } from './apiClient'

describe('formatDetail', () => {
  it('passes a plain HTTPException detail through', () => {
    expect(formatDetail('Обчислювач з такою адресою вже існує')).toBe(
      'Обчислювач з такою адресою вже існує',
    )
  })

  it('names the field of a 422 instead of dumping its JSON', () => {
    const body = [
      { type: 'missing', loc: ['body', 'c_time'], msg: 'Field required' },
      { type: 'missing', loc: ['body', 'address'], msg: 'Field required' },
    ]
    expect(formatDetail(body)).toBe('c_time: Field required; address: Field required')
  })

  it('keeps the message when the issue carries no location', () => {
    expect(formatDetail([{ msg: 'Value error, address must be positive' }])).toBe(
      'Value error, address must be positive',
    )
  })

  it('falls back to JSON for a shape it does not know', () => {
    expect(formatDetail({ code: 17 })).toBe('{"code":17}')
  })
})

describe('a request of one session', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    setSessionHandlers()
  })
  const answer = (status: number) => new Response('{}', { status })

  it('is sent once when asked so, also without an answer', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetch)
    await expect(api.put('/x', {}, { once: true })).rejects.toMatchObject({ status: null })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('called off while the session is renewed, is not repeated in the next one', async () => {
    const session = new AbortController()
    const fetch = vi.fn(async (url: string) => {
      if (!url.endsWith('/auth/me')) return answer(401)
      // The first user left, and the next one is in by now.
      session.abort()
      return answer(200)
    })
    vi.stubGlobal('fetch', fetch)
    const lost = vi.fn()
    setSessionHandlers({ onSessionLost: lost })
    const put = api.put('/x', {}, { once: true, signal: session.signal })
    await expect(put).rejects.toMatchObject({ status: null })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/x', '/api/auth/me'])
    expect(lost).not.toHaveBeenCalled()
  })

  it('called off on its way, is given up at once', async () => {
    const session = new AbortController()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_, reject) =>
            init.signal!.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            ),
          ),
      ),
    )
    const put = api.put('/x', {}, { signal: session.signal })
    session.abort()
    await expect(put).rejects.toMatchObject({ message: 'Request cancelled' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
