import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WeatherAuto } from '@/api/weather'
import { LanguageProvider } from '@/locales/LanguageContext'
import { WeatherAutoPanel } from './WeatherAutoPanel'

/*
 * The panel of the server-side weather update: the switch decides whether
 * the time and the «run now» button are shown at all; the status line reads
 * the server's attempt counter. The API is mocked — no network.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), runNow: vi.fn() }))
vi.mock('@/api/weather', () => ({ weatherAutoApi: api }))

const OFF: WeatherAuto = {
  auto_enabled: false,
  refresh_time: '06:30',
  status: 'idle',
  started_at: null,
  finished_at: null,
  error: null,
  result: null,
  trigger: 'auto',
  failed_attempts: 0,
  next_run_at: null,
  next_retry_at: null,
}
const ON: WeatherAuto = { ...OFF, auto_enabled: true, next_run_at: '2099-01-01T06:30:00' }

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
})
afterEach(() => vi.clearAllMocks())

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <MantineProvider>
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <WeatherAutoPanel />
        </LanguageProvider>
      </QueryClientProvider>
    </MantineProvider>,
  )
}

/** Hidden = not rendered at all, or rendered inside the collapsed block. */
const expectHidden = (el: HTMLElement | null) => {
  if (el) expect(el).not.toBeVisible()
}

describe('WeatherAutoPanel', () => {
  it('hides the time and the run button while the update is off', async () => {
    api.get.mockResolvedValue(OFF)
    renderPanel()
    const sw = await screen.findByRole('switch')
    await waitFor(() => expect(sw).toBeEnabled())
    expect(sw).not.toBeChecked()
    expectHidden(screen.queryByLabelText('Час оновлення'))
    expectHidden(screen.queryByRole('button', { name: /Оновити зараз/, hidden: true }))
  })

  it('shows them, with the stored time and the next run, while it is on', async () => {
    api.get.mockResolvedValue(ON)
    renderPanel()
    const time = await screen.findByLabelText('Час оновлення')
    await waitFor(() => expect(time).toBeVisible())
    expect(time).toHaveValue('06:30')
    expect(screen.getByRole('button', { name: /Оновити зараз/ })).toBeVisible()
    expect(screen.getByText(/Наступний запуск/)).toBeVisible()
  })

  it('switching on saves and reveals the controls', async () => {
    api.get.mockResolvedValue(OFF)
    api.save.mockResolvedValue(ON)
    renderPanel()
    const sw = await screen.findByRole('switch')
    await waitFor(() => expect(sw).toBeEnabled())
    await userEvent.click(sw)
    expect(api.save).toHaveBeenCalledWith({ auto_enabled: true }, expect.anything())
    await waitFor(() => expect(screen.getByLabelText('Час оновлення')).toBeVisible())
    expect(screen.getByRole('button', { name: /Оновити зараз/ })).toBeVisible()
  })

  it('the run button starts a server run and shows the retry state', async () => {
    api.get.mockResolvedValue({
      ...ON,
      status: 'error',
      error: 'ConnectError: no route to host',
      failed_attempts: 1,
      started_at: '2026-12-06T06:30:20',
      finished_at: '2026-12-06T06:31:00',
      next_retry_at: '2099-01-01T07:31:00',
    })
    api.runNow.mockResolvedValue({ ...ON, status: 'running', trigger: 'manual', failed_attempts: 1 })
    renderPanel()
    expect(await screen.findByText(/Спроба 1 з 3 не вдалася · наступна спроба:/)).toBeVisible()
    expect(screen.getByText('ConnectError: no route to host')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: /Оновити зараз/ }))
    expect(api.runNow).toHaveBeenCalledTimes(1)
    // A manual run is not labelled as a retry.
    await waitFor(() => expect(screen.getByText('виконується')).toBeInTheDocument())
    expect(screen.queryByText(/повторна спроба/)).toBeNull()
  })
})
