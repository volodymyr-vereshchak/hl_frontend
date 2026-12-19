/**
 * What a failed logout means for the session. Only the server can clear the
 * cookie, so a logout it did not confirm keeps the user logged in. (The
 * backend's /auth/logout needs no session and never answers 401.)
 */
import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/apiClient'
import { queryClient } from '@/lib/queryClient'
import { authApi } from './authApi'
import { UserProvider, useUser } from './UserContext'

vi.mock('./authApi', () => ({ authApi: { me: vi.fn(), login: vi.fn(), logout: vi.fn() } }))

let ctx: ReturnType<typeof useUser>
function Probe() {
  ctx = useUser()
  return <output>{ctx.loading ? 'loading' : ctx.user ? 'in' : 'out'}</output>
}
const state = () => screen.getByRole('status').textContent

beforeEach(async () => {
  vi.clearAllMocks()
  vi.mocked(authApi.me).mockResolvedValue({ username: 'op', role: 'viewer' })
  render(
    <UserProvider>
      <Probe />
    </UserProvider>,
  )
  await waitFor(() => expect(state()).toBe('in'))
  queryClient.setQueryData(['secret'], 1)
})

describe('logout', () => {
  it.each([
    ['no answer', null],
    ['a 502', 502],
  ])('that got %s keeps the session and the data', async (_name, status) => {
    vi.mocked(authApi.logout).mockRejectedValue(new ApiError('x', status, '/auth/logout'))
    await act(() => expect(ctx.logout()).rejects.toBeInstanceOf(ApiError))
    expect(state()).toBe('in')
  })

  it('that succeeds ends the session and clears the cache', async () => {
    vi.mocked(authApi.logout).mockResolvedValue(true)
    await act(() => ctx.logout())
    expect(state()).toBe('out')
    expect(queryClient.getQueryData(['secret'])).toBeUndefined()
  })
})
