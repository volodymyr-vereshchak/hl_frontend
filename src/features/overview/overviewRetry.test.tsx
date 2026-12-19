/**
 * Coming back after the connection was lost, on both overviews, with the
 * branch list failing too: the data must catch up without a reload.
 */
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MobileApp } from '@/features/mobile/MobileApp'
import { useMobileStore } from '@/features/mobile/mobileStore'
import { LanguageProvider } from '@/locales/LanguageContext'
import { TOPOLOGY_KEYS } from '@/lib/topologyKeys'
import { useSelectionStore } from '@/store/selectionStore'
import { browserStubs, fakeBackend, hoursUpTo } from '@/test/fakeBackend'
import { OverviewPage } from './OverviewPage'

vi.mock('@/features/auth/UserContext', () => ({
  useUser: () => ({ user: { username: 'op', role: 'viewer' }, logout: vi.fn() }),
}))

const NO_SERVER = /Немає звʼязку із сервером/
let back: ReturnType<typeof fakeBackend>

beforeAll(browserStubs)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 16, 13, 30) })
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  useMobileStore.setState(useMobileStore.getInitialState(), true)
  useSelectionStore.setState({ branchId: 1, lineId: null, lineMeta: null })
  back = fakeBackend()
  back.db.lines = [
    { id: 1, name: 'Нитка 1', lumg_id: 10, include_in_report: true, is_high_pressure: true },
  ] as never
  back.db.hourly = hoursUpTo(1, '2026-12-16T12', 48, () => ({ volume: 10, pressure: 1 }))
})
afterEach(() => {
  focusManager.setFocused(undefined)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function open(which: 'desktop' | 'mobile') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createMemoryRouter(
    [
      { path: '/m/*', element: <MobileApp /> },
      { path: '/overview', element: <OverviewPage /> },
    ],
    { initialEntries: [which === 'mobile' ? '/m/overview' : '/overview'] },
  )
  render(
    <MantineProvider>
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <RouterProvider router={router} />
        </LanguageProvider>
      </QueryClientProvider>
    </MantineProvider>,
  )
  return client
}
const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000)
const text = () => (document.body.textContent ?? '').replace(/\s/g, ' ')
/** One more hour of 5000 m³: the 24-hour volume goes from 240 to 5 230. */
const newHour = () =>
  back.db.hourly.push({ line_id: 1, period: '2026-12-16T13:00:00', volume: 5000, pressure: 2 })

/** Loads, then loses the connection while everything stale is asked again. */
async function loseConnection(client: QueryClient) {
  await screen.findByText('Нитка 1')
  later(6)
  back.db.failing.set('/', null)
  await act(async () => {
    await client.refetchQueries({ queryKey: TOPOLOGY_KEYS.overview })
    await client.refetchQueries({ queryKey: ['overview'] })
    await client.refetchQueries({ queryKey: ['hourly-last-period'] })
  })
  expect(await screen.findByText(NO_SERVER)).toBeInTheDocument()
  expect(client.getQueryState(TOPOLOGY_KEYS.overview)?.status).toBe('error')
  later(1)
  back.db.failing.clear()
  newHour()
}

describe('desktop overview', () => {
  it('catches up when the tab gets focus again', async () => {
    const client = open('desktop')
    await loseConnection(client)
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await waitFor(() => expect(text()).toContain('5 230'))
    expect(screen.queryByText(NO_SERVER)).toBeNull()
  })

  it('catches up when the minute poll sees a new hour', async () => {
    const client = open('desktop')
    await loseConnection(client)
    await act(() => client.refetchQueries({ queryKey: ['hourly-last-period'] }))
    await waitFor(() => expect(text()).toContain('5 230'))
    expect(screen.queryByText(NO_SERVER)).toBeNull()
  })
})

describe('mobile overview', () => {
  it('catches up on «Повторити»', async () => {
    const client = open('mobile')
    await loseConnection(client)
    await userEvent.click(screen.getByRole('button', { name: 'Повторити' }))
    await waitFor(() => expect(text()).toContain('5 230'))
    expect(screen.queryByText(NO_SERVER)).toBeNull()
    await waitFor(() =>
      expect(client.getQueryState(TOPOLOGY_KEYS.overview)?.status).toBe('success'),
    )
  })

  it('catches up on the refresh button in the header', async () => {
    const client = open('mobile')
    await loseConnection(client)
    await userEvent.click(screen.getByRole('button', { name: 'Оновити' }))
    await waitFor(() => expect(text()).toContain('5 230'))
  })

  it('opens once the branch list loads, after it failed on the first try', async () => {
    back.db.failing.set('/grmu_branch/', null)
    open('mobile')
    expect(await screen.findByText(NO_SERVER)).toBeInTheDocument()
    back.db.failing.clear()
    await userEvent.click(screen.getByRole('button', { name: 'Повторити' }))
    expect(await screen.findByText('Нитка 1')).toBeInTheDocument()
    expect(screen.queryByText(NO_SERVER)).toBeNull()
  })
})
