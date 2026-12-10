import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '@/locales/LanguageContext'
import { calculateTrendPercentages, shareKey } from '@/domain/grsTrends'
import { useSelectionStore } from '@/store/selectionStore'
import { GrsTrendsPage } from './GrsTrendsPage'

/*
 * The industry (промисловість) switch of the trends report: it either loads
 * completely, after a few attempts, or the trends say loudly that they are
 * shown without it — never silently.
 */

vi.mock('./useBranchLines', () => ({
  useBranches: () => ({ data: [{ id: 9, name: 'Запорізька філія' }] }),
  useEnsureValidBranch: () => undefined,
  useBranchLines: () => ({
    data: [
      { id: 1, name: 'ГРС Перша', kind: 'physical', include_in_trends: true },
      { id: 2, name: 'Кільце', kind: 'virtual', include_in_trends: true },
      { id: 3, name: 'ГРС ДПД', kind: 'dpd', include_in_trends: true },
      { id: 4, name: 'Не в трендах', kind: 'physical', include_in_trends: false },
    ],
  }),
}))

const archive = vi.hoisted(() => ({
  phys: vi.fn(),
  virt: vi.fn(),
  dpd: vi.fn(),
}))
vi.mock('@/api/entities', () => ({
  archiveDataApi: { getDailyData: archive.phys, getHourlyData: archive.phys },
  archiveDataVirtualApi: { getDailyData: archive.virt, getHourlyData: archive.virt },
  dpdLineApi: { getDailyData: archive.dpd, getHourlyData: archive.dpd },
}))

// The industry fetcher itself; the stream semantics behind it are covered in
// src/domain/enterpriseFetch.test.ts.
const enterprise = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('@/domain/enterpriseVolumes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/domain/enterpriseVolumes')>()),
  getEnterpriseFetchFn: () => enterprise.fetch,
}))
// No real pauses between attempts in a test.
vi.mock('./enterpriseRetry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./enterpriseRetry')>()),
  ENTERPRISE_RETRY_PAUSES_MS: [0, 0],
}))
// Mantine's date popover is not what is under test: a button stands in for
// the picker and moves the period to January 2025.
vi.mock('@/features/archive/PeriodPicker', () => ({
  PeriodPicker: ({ onChange }: { onChange: (v: { from: string; to: string }) => void }) => (
    <button type="button" onClick={() => onChange({ from: '2025-01-01', to: '2025-01-31' })}>
      інший період
    </button>
  ),
}))
// The export is how the test reads the computed shares: recharts draws
// nothing in jsdom.
const xlsx = vi.hoisted(() => ({ writeSheet: vi.fn() }))
vi.mock('@/lib/xlsx', () => ({ writeSheet: xlsx.writeSheet }))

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
  Element.prototype.scrollIntoView ??= () => {}
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

const days = ['2026-11-01', '2026-11-02', '2026-11-03']
const rowsOf = (lineId: number) => days.map((period) => ({ line_id: lineId, period, volume: 100 }))
/** 20 m³ of industry on the first day of line 1: net 80/100/100 instead of 100/100/100. */
const industry = [{ line_id: 1, period: '2026-11-01', total_volume: 20 }]

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  useSelectionStore.setState({ branchId: 9 })
  archive.phys.mockResolvedValue(rowsOf(1))
  archive.virt.mockResolvedValue(rowsOf(2))
  archive.dpd.mockResolvedValue(rowsOf(3))
})
// Reset, not clear: implementations must not leak from one test to the next.
afterEach(() => vi.resetAllMocks())

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <MantineProvider>
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <GrsTrendsPage />
        </LanguageProvider>
      </QueryClientProvider>
    </MantineProvider>,
  )
}

const WARNING = /Промисловість не завантажилась/

async function runWithIndustry(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('switch', { name: 'Промисловість' }))
  await user.click(screen.getByRole('button', { name: 'Завантажити дані' }))
  // The run is over once the Excel button is enabled.
  await waitFor(() => expect(screen.getByRole('button', { name: 'Excel' })).toBeEnabled())
}

/** Line 1's share per day, as exported. */
async function exportedShares(user: ReturnType<typeof userEvent.setup>) {
  xlsx.writeSheet.mockClear()
  await user.click(screen.getByRole('button', { name: 'Excel' }))
  const [, , [header, ...body]] = xlsx.writeSheet.mock.calls[0] as [
    string,
    string,
    (string | number)[][],
  ]
  const col = header.indexOf('ГРС Перша, %')
  return body.map((r) => Math.round(Number(r[col]) * 100) / 100)
}

/** Line 1's shares as the domain computes them, rounded like exportedShares. */
function sharesOf(records: typeof industry) {
  const rows = [1, 2, 3].flatMap(rowsOf)
  return calculateTrendPercentages(rows, records, 'daily').map(
    (p) => Math.round(Number(p[shareKey(1)]) * 100) / 100,
  )
}
const GROSS = sharesOf([])
const NET = sharesOf(industry)

describe('GrsTrendsPage — industry', () => {
  it('the fixture tells the two apart', () => {
    expect(NET).not.toEqual(GROSS)
  })

  it('three failed attempts: trends without industry and a warning', async () => {
    // A server message ending in a period must not produce «..».
    enterprise.fetch.mockRejectedValue(new Error('DPD недоступний.'))
    const user = userEvent.setup()
    renderPage()
    await runWithIndustry(user)

    expect(enterprise.fetch).toHaveBeenCalledTimes(3)
    expect(
      await screen.findByText(
        'Промисловість не завантажилась: DPD недоступний. Тренди показано без віднімання промисловості.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Повторити' })).toBeInTheDocument()
    expect(await exportedShares(user)).toEqual(GROSS)
  })

  it('one failure then success: no warning, industry subtracted', async () => {
    enterprise.fetch.mockRejectedValueOnce(new Error('обрив')).mockResolvedValueOnce(industry)
    const user = userEvent.setup()
    renderPage()
    await runWithIndustry(user)

    expect(enterprise.fetch).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(WARNING)).toBeNull()
    expect(await exportedShares(user)).toEqual(NET)
  })

  it('«Повторити» refetches only the industry and clears the warning', async () => {
    enterprise.fetch.mockRejectedValue(new Error('DPD недоступний'))
    const user = userEvent.setup()
    renderPage()
    await runWithIndustry(user)
    await screen.findByText(WARNING)

    enterprise.fetch.mockReset().mockResolvedValue(industry)
    await user.click(screen.getByRole('button', { name: 'Повторити' }))
    await waitFor(() => expect(screen.queryByText(WARNING)).toBeNull())

    expect(enterprise.fetch).toHaveBeenCalledTimes(1)
    expect(archive.phys).toHaveBeenCalledTimes(1)
    expect(archive.virt).toHaveBeenCalledTimes(1)
    expect(archive.dpd).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Excel' })).toBeEnabled())
    expect(await exportedShares(user)).toEqual(NET)
  })

  it('the switch after a run: off recomputes without network and drops the warning, on fetches only industry', async () => {
    enterprise.fetch.mockRejectedValue(new Error('DPD недоступний'))
    const user = userEvent.setup()
    renderPage()
    await runWithIndustry(user)
    await screen.findByText(WARNING)

    const sw = screen.getByRole('switch', { name: 'Промисловість' })
    await user.click(sw)
    expect(screen.queryByText(WARNING)).toBeNull()
    expect(enterprise.fetch).toHaveBeenCalledTimes(3)

    enterprise.fetch.mockReset().mockResolvedValue(industry)
    await user.click(sw)
    await waitFor(() => expect(enterprise.fetch).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Excel' })).toBeEnabled())
    expect(await exportedShares(user)).toEqual(NET)
    expect(archive.phys).toHaveBeenCalledTimes(1)
  })

  it('asks the industry for the trend lines of every kind, DPD lines included', async () => {
    enterprise.fetch.mockResolvedValue([])
    const user = userEvent.setup()
    renderPage()
    await runWithIndustry(user)
    // Enterprises can sit on a DPD line (Enterprise.dpd_line_id), and all line
    // kinds share one id sequence — so the DPD id is wanted, not a collision.
    expect(enterprise.fetch).toHaveBeenCalledWith(
      [1, 2, 3],
      expect.any(String),
      expect.any(String),
      'daily',
      expect.any(Function),
      expect.any(AbortSignal),
    )
  })

  it('while the retries run, the progress names the attempt and the switch is locked', async () => {
    let finish!: (v: typeof industry) => void
    enterprise.fetch
      .mockRejectedValueOnce(new Error('обрив'))
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('switch', { name: 'Промисловість' }))
    await user.click(screen.getByRole('button', { name: 'Завантажити дані' }))

    expect(await screen.findByText('Промисловість: спроба 2 з 3')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Промисловість' })).toBeDisabled()

    await act(async () => finish(industry))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Excel' })).toBeEnabled())
    expect(screen.getByRole('switch', { name: 'Промисловість' })).toBeEnabled()
    expect(await exportedShares(user)).toEqual(NET)
  })

  it('switching on after a run asks for the period of that run, not the one picked since', async () => {
    enterprise.fetch.mockResolvedValue(industry)
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Завантажити дані' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Excel' })).toBeEnabled())
    const [, from, to] = archive.phys.mock.calls[0] as [number[], string, string]

    await user.click(screen.getByRole('button', { name: 'інший період' }))
    await user.click(screen.getByRole('switch', { name: 'Промисловість' }))
    await waitFor(() => expect(enterprise.fetch).toHaveBeenCalledTimes(1))
    expect(enterprise.fetch.mock.calls[0].slice(1, 4)).toEqual([from, to, 'daily'])
    expect(from).not.toBe('2025-01-01')
    expect(archive.phys).toHaveBeenCalledTimes(1)
  })

  it('unmount cancels the industry poll', async () => {
    let signal: AbortSignal | undefined
    enterprise.fetch.mockImplementation(
      (_l: number[], _f: string, _t: string, _p: string, _o: unknown, s: AbortSignal) => {
        signal = s
        return new Promise((_, reject) =>
          s.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))),
        )
      },
    )
    const user = userEvent.setup()
    const { unmount } = renderPage()
    await user.click(screen.getByRole('switch', { name: 'Промисловість' }))
    await user.click(screen.getByRole('button', { name: 'Завантажити дані' }))
    await waitFor(() => expect(signal).toBeDefined())
    expect(signal!.aborted).toBe(false)

    unmount()
    expect(signal!.aborted).toBe(true)
    // Let a timer tick pass: a retry scheduled after the abort would fire here.
    await act(() => new Promise((r) => setTimeout(r, 0)))
    // One attempt only: an abort is not a failure worth retrying.
    expect(enterprise.fetch).toHaveBeenCalledTimes(1)
  })
})
