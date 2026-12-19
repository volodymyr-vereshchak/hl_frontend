/**
 * Both overviews over one in-memory backend: the same numbers, and failure,
 * emptiness and old data never taken for one another.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MobileApp } from '@/features/mobile/MobileApp'
import { useMobileStore } from '@/features/mobile/mobileStore'
import { LanguageProvider } from '@/locales/LanguageContext'
import { useSelectionStore } from '@/store/selectionStore'
import { browserStubs, fakeBackend, hoursUpTo } from '@/test/fakeBackend'
import { OverviewPage } from './OverviewPage'

vi.mock('@/features/auth/UserContext', () => ({
  useUser: () => ({ user: { username: 'op', role: 'viewer' }, logout: vi.fn() }),
}))

const NO_SERVER = /Немає звʼязку із сервером/
const NO_DATA = /Немає даних за останні 24 години|Немає ліній, позначених «В огляді», у цій філії/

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
    {
      id: 1,
      name: 'Нитка 1',
      lumg_id: 10,
      include_in_report: true,
      is_high_pressure: true,
      pressure_unit: 'кгс/см²',
    } as never,
  ]
  // 24 hours of 10 after 24 hours of 8; pressure 1.00 … 1.47.
  back.db.hourly = hoursUpTo(1, '2026-12-16T12', 48, (i) => ({
    volume: i < 24 ? 8 : 10,
    pressure: 1 + i / 100,
  }))
})
afterEach(() => {
  focusManager.setFocused(undefined)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const addDpd = () => {
  back.db.dpdLines = [{ id: 7, name: 'ДПД 1', lumg_id: 10, branch_id: 1, include_in_report: true }]
  back.db.hourlyDpd = hoursUpTo(7, '2026-12-16T13', 48, () => ({
    volume: 100,
    pressure: 0.3,
    press_unit: 'МПа',
  }))
}

function open(which: 'desktop' | 'mobile') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false } },
  })
  const router = createMemoryRouter(
    [
      { path: '/m/*', element: <MobileApp /> },
      { path: '/overview', element: <OverviewPage /> },
    ],
    { initialEntries: [which === 'mobile' ? '/m/overview' : '/overview'] },
  )
  const view = render(
    <MantineProvider>
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <RouterProvider router={router} />
        </LanguageProvider>
      </QueryClientProvider>
    </MantineProvider>,
  )
  return { client, ...view }
}
const pageText = () => (document.body.textContent ?? '').replace(/\s/g, ' ')
const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000)

describe.each(['desktop', 'mobile'] as const)('%s overview', (which) => {
  it('shows the volumes, the last hour and the pressure of the data', async () => {
    addDpd()
    open(which)
    await screen.findByText('Нитка 1')
    const text = pageText()
    // 24 × 10 + 24 × 100; before that 24 × 8 + 24 × 100.
    expect(text).toContain('2 640')
    expect(text).toContain('2 400')
    expect(text).toContain('2 / 2')
    expect(text).toMatch(/1[.,]47/)
    expect(text).toMatch(/0[.,]30/)
    expect(text).toContain('МПа')
  })

  it.each([
    ['of the rows', '/hourly/'],
    ['of the newest hour', '/hourly_last_period/'],
  ])('reports a lost connection %s as such', async (_name, endpoint) => {
    back.db.failing.set(endpoint, null)
    open(which)
    expect(await screen.findByText(NO_SERVER)).toBeInTheDocument()
    expect(screen.queryByText(NO_DATA)).toBeNull()
  })

  it('reports a server error as an error', async () => {
    back.db.failing.set('/hourly/', 500)
    open(which)
    expect(await screen.findByText(/Помилка завантаження даних/)).toBeInTheDocument()
    expect(screen.queryByText(NO_DATA)).toBeNull()
  })

  it.each([
    ['rows', '/hourly_dpd/'],
    ['list of lines', '/dpd_lines/'],
  ])('does not call a branch of ДПД lines empty when their %s fail', async (_name, endpoint) => {
    addDpd()
    back.db.lines = []
    back.db.failing.set(endpoint, null)
    open(which)
    await waitFor(() => expect(pageText()).toMatch(/Немає (даних|ліній|звʼязку)/))
    expect(screen.queryByText(NO_DATA)).toBeNull()
    expect(screen.getByText(NO_SERVER)).toBeInTheDocument()
  })

  it('still says "no data" when the server has none', async () => {
    back.db.hourly = []
    open(which)
    expect(await screen.findByText(NO_DATA)).toBeInTheDocument()
    expect(screen.queryByText(NO_SERVER)).toBeNull()
  })

  it('keeps the data under a connection notice when a refresh fails', async () => {
    const { client } = open(which)
    await screen.findByText('Нитка 1')
    later(5)
    back.db.failing.set('/', null)
    await act(() => client.invalidateQueries({ queryKey: ['overview'] }))
    expect(await screen.findByText(NO_SERVER)).toBeInTheDocument()
    expect(screen.getByText('Нитка 1')).toBeInTheDocument()
    expect(pageText()).toContain('240')
  })
})

describe('mobile overview, line by line', () => {
  it('shows pressure limits and both changes in the sheet, and opens the last gas day', async () => {
    // Stopped at 05:00 on the 15th, which is still the gas day of the 14th.
    back.db.lines.push({
      id: 2,
      name: 'Нитка 2',
      lumg_id: 10,
      include_in_report: true,
      is_high_pressure: true,
    } as never)
    back.db.hourly.push(...hoursUpTo(2, '2026-12-15T05', 30, () => ({ volume: 1, pressure: 3 })))
    open('mobile')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /^Нитка 1/ }))
    let sheet = await screen.findByRole('dialog')
    // 25 stamps, from the last record back to the same hour a day before.
    expect(sheet.textContent).toContain('1,23')
    expect(sheet.textContent).toContain('1,47')
    expect(sheet.textContent).toContain('+25,0')
    await user.click(within(sheet).getByRole('button', { name: 'Закрити' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await user.click(screen.getByRole('button', { name: /^Нитка 2.*відстає/ }))
    sheet = await screen.findByRole('dialog')
    expect(sheet.textContent).toContain('1 дн 7 год')
    await user.click(within(sheet).getByRole('button', { name: /Годинний/ }))
    await waitFor(() =>
      expect(useMobileStore.getState().periods.hourly).toEqual({
        from: '2026-12-14',
        to: '2026-12-14',
      }),
    )
  })

  it('recovers on retry after the branch list failed to refresh as well', async () => {
    const user = userEvent.setup()
    open('mobile')
    await screen.findByText('Нитка 1')
    // Six minutes later, with the VPN gone, the user looks at an archive and
    // comes back. The branch list is stale by then and is asked for again.
    later(6)
    back.db.failing.set('/', null)
    await user.click(screen.getByRole('button', { name: 'Добовий' }))
    await user.click(await screen.findByRole('button', { name: 'Огляд' }))
    expect(await screen.findByText(NO_SERVER)).toBeInTheDocument()
    expect(screen.getByText('Нитка 1')).toBeInTheDocument()

    later(1)
    back.db.failing.clear()
    back.db.hourly.push({ line_id: 1, period: '2026-12-16T13:00:00', volume: 5000, pressure: 2 })
    await user.click(screen.getByRole('button', { name: 'Повторити' }))
    await waitFor(() => expect(screen.queryByText(NO_SERVER)).toBeNull())
    expect(pageText()).toContain('5 230')
  })
})
