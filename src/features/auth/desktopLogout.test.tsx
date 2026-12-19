/**
 * Logout from the desktop user menu: a logout the server never confirmed says
 * so and keeps the session; a confirmed one ends it as before.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppProviders } from '@/app/providers'
import { browserStubs } from '@/test/fakeBackend'
import { theme } from '@/theme/theme'
import { UserBadge } from './UserBadge'
import { useUser } from './UserContext'

vi.setConfig({ testTimeout: 20_000 })

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
let onLogout: () => Promise<Response>
const fetchMock = vi.fn(async (url: string | URL | Request) => {
  const u = String(url)
  if (u.includes('/auth/me')) return json({ username: 'op', display_name: 'Іваненко Олена', role: 'viewer' })
  if (u.includes('/auth/logout')) return onLogout()
  return json([])
})

function Who() {
  const { user } = useUser()
  return <div data-testid="who">{user ? user.username : 'nobody'}</div>
}

beforeAll(browserStubs)
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  // The notification store outlives a render.
  act(() => notifications.clean())
  cleanup()
  vi.unstubAllGlobals()
})

/**
 * The menu in Mantine's test mode. Mantine hides an open dropdown whose target
 * is scrolled out of view, and in jsdom, where every size is 0, that is any
 * target: the menu showed for a frame and then got `display: none` for good,
 * so finding «Вийти» was a race.
 */
async function logOut() {
  render(
    <AppProviders>
      <MantineProvider theme={theme} env="test">
        <UserBadge />
      </MantineProvider>
      <Who />
    </AppProviders>,
  )
  await userEvent.click(await screen.findByText('Іваненко Олена'))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Вийти' }))
}

describe('desktop logout', () => {
  it.each([
    ['no connection', () => Promise.reject(new TypeError('Failed to fetch')), 'Немає звʼязку із сервером'],
    ['a server error', async () => json({ detail: 'boom' }, 502), '502'],
  ])('that fails on %s says so and keeps the session', async (_name, fail, detail) => {
    onLogout = fail
    await logOut()
    expect(await screen.findByText('Ви не вийшли з облікового запису', {}, { timeout: 15_000 })).toBeInTheDocument()
    expect(screen.getByText(new RegExp(detail))).toBeInTheDocument()
    expect(screen.getByTestId('who')).toHaveTextContent('op')
  })

  it('that succeeds ends the session without a message', async () => {
    onLogout = async () => json(true)
    await logOut()
    await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('nobody'))
    expect(screen.queryByText('Ви не вийшли з облікового запису')).toBeNull()
  })
})
