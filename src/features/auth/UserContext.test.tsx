import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, setSessionHandlers } from '@/lib/apiClient'
import { queryClient } from '@/lib/queryClient'
import { authApi } from './authApi'
import { UserProvider, useUser } from './UserContext'

vi.mock('./authApi', () => ({ authApi: { me: vi.fn(), login: vi.fn(), logout: vi.fn() } }))
vi.mock('@/lib/apiClient', async (original) => ({
  ...(await original<typeof import('@/lib/apiClient')>()),
  setSessionHandlers: vi.fn(),
}))

const me = vi.mocked(authApi.me)
const USER = { id: 1, username: 'operator', role: 'viewer' } as never

/** The same decision the app makes: loading, no server, login, or the app. */
function Probe() {
  const { user, loading, serverError, retrySession } = useUser()
  const state = loading ? 'loading' : serverError ? 'no-server' : user ? 'app' : 'login'
  return (
    <>
      <output>{state}</output>
      <button onClick={() => void retrySession()}>retry</button>
    </>
  )
}

const open = () =>
  render(
    <UserProvider>
      <Probe />
    </UserProvider>,
  )
const state = () => screen.getByRole('status').textContent

beforeEach(() => vi.clearAllMocks())

describe('session check on start', () => {
  it('asks to log in on a 401', async () => {
    me.mockRejectedValue(new ApiError('Not authenticated', 401, '/auth/me'))
    open()
    await waitFor(() => expect(state()).toBe('login'))
  })

  it.each([
    ['no answer', null],
    ['a 500', 500],
    ['a 502 from nginx', 502],
  ])('reports the server, not a lost session, on %s', async (_name, status) => {
    me.mockRejectedValue(new ApiError('failed', status, '/auth/me'))
    open()
    await waitFor(() => expect(state()).toBe('no-server'))
  })

  it('opens the app once a retry gets through', async () => {
    me.mockRejectedValueOnce(new ApiError('failed', null, '/auth/me')).mockResolvedValue(USER)
    open()
    await waitFor(() => expect(state()).toBe('no-server'))
    await userEvent.click(screen.getByText('retry'))
    await waitFor(() => expect(state()).toBe('app'))
  })

  it('goes to the login form when the retry finds the session gone', async () => {
    me.mockRejectedValueOnce(new ApiError('failed', null, '/auth/me')).mockRejectedValue(
      new ApiError('Not authenticated', 401, '/auth/me'),
    )
    open()
    await waitFor(() => expect(state()).toBe('no-server'))
    await userEvent.click(screen.getByText('retry'))
    await waitFor(() => expect(state()).toBe('login'))
  })
})

it('drops to the login form and empties the cache when the session is lost', async () => {
  me.mockResolvedValue(USER)
  open()
  await waitFor(() => expect(state()).toBe('app'))
  queryClient.setQueryData(['secret'], 1)

  const { onSessionLost } = vi.mocked(setSessionHandlers).mock.calls[0][0]!
  act(() => onSessionLost!('expired'))

  expect(state()).toBe('login')
  expect(queryClient.getQueryData(['secret'])).toBeUndefined()
})
