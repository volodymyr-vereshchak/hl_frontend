import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '@/locales/LanguageContext'
import { calculateTrendPercentages, shareKey } from '@/domain/grsTrends'
import { ApiError } from '@/lib/apiClient'
import { useSelectionStore } from '@/store/selectionStore'
import { GrsTrendsPage } from './GrsTrendsPage'

/*
 * The industry (промисловість) switch of the trends report: it either loads
 * completely, after a few attempts, or the trends say loudly that they are
 * shown without it — never silently.
 */

const BASE_LINES = [
  { id: 1, name: 'ГРС Перша', kind: 'physical', include_in_trends: true },
  { id: 2, name: 'Кільце', kind: 'virtual', include_in_trends: true },
  { id: 3, name: 'ГРС ДПД', kind: 'dpd', include_in_trends: true },
  { id: 4, name: 'Не в трендах', kind: 'physical', include_in_trends: false },
]
// A test may add lines; the reference stays stable between renders.
const branch = vi.hoisted(() => ({ lines: [] as unknown[] }))
vi.mock('./useBranchLines', () => ({
  useBranches: () => ({ data: [{ id: 9, name: 'Запорізька філія' }] }),
  useEnsureValidBranch: () => undefined,
  useBranchLines: () => ({ data: branch.lines }),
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
vi.mock('./fetchRetry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./fetchRetry')>()),
  RETRY_PAUSES_MS: [0, 0],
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
  branch.lines = BASE_LINES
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

/** The exported sheet: header and body rows. */
async function exportedSheet(user: ReturnType<typeof userEvent.setup>) {
  xlsx.writeSheet.mockClear()
  await user.click(screen.getByRole('button', { name: 'Excel' }))
  const [, , [header, ...body]] = xlsx.writeSheet.mock.calls[0] as [
    string,
    string,
    (string | number)[][],
  ]
  return { header, body }
}

/** A line's share per day, as exported (line 1 by default). */
async function exportedShares(user: ReturnType<typeof userEvent.setup>, line = 'ГРС Перша') {
  const { header, body } = await exportedSheet(user)
  const col = header.indexOf(`${line}, %`)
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

describe('GrsTrendsPage — archives', () => {
  const ARCHIVE_WARNING = /не завантажився/

  async function runPlain(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'Завантажити дані' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Excel' })).toBeEnabled())
  }

  it('a kind failing every attempt: trends from the rest, a warning naming the archive and its lines', async () => {
    // A trailing period must not produce «..».
    archive.dpd.mockRejectedValue(new Error('Таймаут.'))
    const user = userEvent.setup()
    renderPage()
    await runPlain(user)

    expect(archive.dpd).toHaveBeenCalledTimes(3)
    expect(archive.phys).toHaveBeenCalledTimes(1)
    expect(archive.virt).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Архів ліній ДПД не завантажився: Таймаут.')).toBeInTheDocument()
    expect(
      screen.getByText(
        'На графіку немає ліній: ГРС ДПД. Їх не враховано й у медіані, коридорі та лічильнику «поза коридором».',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Повторити' })).toBeInTheDocument()

    const { header } = await exportedSheet(user)
    expect(header).toContain('ГРС Перша, %')
    expect(header).toContain('Кільце, %')
    expect(header).not.toContain('ГРС ДПД, %')
  })

  it('a kind failing once then loading: no warning, every line present', async () => {
    archive.dpd.mockRejectedValueOnce(new Error('обрив')).mockResolvedValueOnce(rowsOf(3))
    const user = userEvent.setup()
    renderPage()
    await runPlain(user)

    expect(archive.dpd).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(ARCHIVE_WARNING)).toBeNull()
    const { header } = await exportedSheet(user)
    expect(header).toEqual(expect.arrayContaining(['ГРС Перша, %', 'Кільце, %', 'ГРС ДПД, %']))
  })

  it('while a kind retries, the progress names its archive and attempt', async () => {
    let finish!: (v: ReturnType<typeof rowsOf>) => void
    archive.dpd
      .mockRejectedValueOnce(new Error('обрив'))
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Завантажити дані' }))

    expect(await screen.findByText('Архів ліній ДПД: спроба 2 з 3')).toBeInTheDocument()
    await act(async () => finish(rowsOf(3)))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Excel' })).toBeEnabled())
    expect(screen.queryByText(ARCHIVE_WARNING)).toBeNull()
  })

  it('«Повторити» refetches only the failed kind and brings its lines back', async () => {
    archive.dpd.mockRejectedValue(new Error('Таймаут'))
    const user = userEvent.setup()
    renderPage()
    await runPlain(user)
    await screen.findByText(ARCHIVE_WARNING)

    archive.dpd.mockReset().mockResolvedValue(rowsOf(3))
    await user.click(screen.getByRole('button', { name: 'Повторити' }))
    await waitFor(() => expect(screen.queryByText(ARCHIVE_WARNING)).toBeNull())
    expect(screen.queryByText(/На графіку немає ліній/)).toBeNull()

    expect(archive.dpd).toHaveBeenCalledTimes(1)
    expect(archive.phys).toHaveBeenCalledTimes(1)
    expect(archive.virt).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Excel' })).toBeEnabled())
    const { header } = await exportedSheet(user)
    expect(header).toEqual(expect.arrayContaining(['ГРС Перша, %', 'Кільце, %', 'ГРС ДПД, %']))
    // The retry merged the new rows with the ones already there: same shares
    // as a clean run of all three kinds.
    expect(await exportedShares(user)).toEqual(GROSS)
  })

  it('every kind failing: the error instead of trends', async () => {
    archive.phys.mockRejectedValue(new Error('Сервер недоступний'))
    archive.virt.mockRejectedValue(new Error('Сервер недоступний'))
    archive.dpd.mockRejectedValue(new Error('Сервер недоступний'))
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Завантажити дані' }))

    // Every failed archive is named in the error.
    expect(
      await screen.findByText(
        'Архів фізичних ліній не завантажився: Сервер недоступний. ' +
          'Архів віртуальних ліній не завантажився: Сервер недоступний. ' +
          'Архів ліній ДПД не завантажився: Сервер недоступний.',
      ),
    ).toBeInTheDocument()
    expect(archive.phys).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('button', { name: 'Excel' })).toBeDisabled()
    // The error replaces the trends; there is no partial-load warning.
    expect(screen.queryByText(/На графіку немає ліній/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Повторити' })).toBeNull()
  })

  it('more than five missing lines: the first five by name, then «і ще N»', async () => {
    const extra = [10, 11, 12, 13, 14, 15, 16].map((id) => ({
      id,
      name: `ДПД ${id}`,
      kind: 'dpd',
      include_in_trends: true,
    }))
    branch.lines = [...BASE_LINES, ...extra]
    archive.dpd.mockRejectedValue(new Error('Таймаут'))
    const user = userEvent.setup()
    renderPage()
    await runPlain(user)

    // 8 DPD lines: ГРС ДПД + ДПД 10…16.
    expect(
      await screen.findByText(
        /^На графіку немає ліній: ГРС ДПД, ДПД 10, ДПД 11, ДПД 12, ДПД 13 і ще 3\./,
      ),
    ).toBeInTheDocument()
  })

  it('a retry that fails again keeps the warning with the new reason and the rows as they were', async () => {
    archive.dpd.mockRejectedValue(new Error('Таймаут'))
    const user = userEvent.setup()
    renderPage()
    await runPlain(user)
    await screen.findByText('Архів ліній ДПД не завантажився: Таймаут.')
    const before = await exportedSheet(user)

    archive.dpd.mockReset().mockRejectedValue(new Error('Немає зв’язку'))
    await user.click(screen.getByRole('button', { name: 'Повторити' }))
    expect(
      await screen.findByText('Архів ліній ДПД не завантажився: Немає зв’язку.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Таймаут/)).toBeNull()
    expect(archive.dpd).toHaveBeenCalledTimes(3)
    expect(archive.phys).toHaveBeenCalledTimes(1)

    await waitFor(() => expect(screen.getByRole('button', { name: 'Excel' })).toBeEnabled())
    expect(await exportedSheet(user)).toEqual(before)
  })

  it('no trend lines left: only that error, the previous run is cleared', async () => {
    archive.dpd.mockRejectedValue(new Error('Таймаут'))
    const user = userEvent.setup()
    renderPage()
    await runPlain(user)
    await screen.findByText(ARCHIVE_WARNING)

    branch.lines = []
    // Any state change re-renders the page with the new (empty) line list.
    await user.click(screen.getByRole('button', { name: 'інший період' }))
    await user.click(screen.getByRole('button', { name: 'Завантажити дані' }))

    expect(
      await screen.findByText('Немає ліній з позначкою «у тренди» для цієї філії'),
    ).toBeInTheDocument()
    expect(screen.queryByText(ARCHIVE_WARNING)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Повторити' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Excel' })).toBeDisabled()
    expect(archive.phys).toHaveBeenCalledTimes(1)
  })

  it('a 4xx is not retried', async () => {
    archive.dpd.mockRejectedValue(new ApiError('Невірний період', 400))
    const user = userEvent.setup()
    renderPage()
    await runPlain(user)

    expect(archive.dpd).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Архів ліній ДПД не завантажився: Невірний період.')).toBeInTheDocument()
  })

  it('with industry on, a partial failure still fetches it; after «Повторити» it covers the new lines', async () => {
    // 20 m³ of industry on line 3, the one whose archive fails at first.
    const dpdIndustry = [{ line_id: 3, period: '2026-11-01', total_volume: 20 }]
    const rows = [1, 2, 3].flatMap(rowsOf)
    const share3 = (records: typeof dpdIndustry) =>
      calculateTrendPercentages(rows, records, 'daily').map(
        (p) => Math.round(Number(p[shareKey(3)]) * 100) / 100,
      )
    expect(share3(dpdIndustry)).not.toEqual(share3([]))

    archive.dpd.mockRejectedValue(new Error('Таймаут'))
    enterprise.fetch.mockResolvedValue(dpdIndustry)
    const user = userEvent.setup()
    renderPage()
    await runWithIndustry(user)
    await screen.findByText(ARCHIVE_WARNING)
    expect(enterprise.fetch).toHaveBeenCalledTimes(1)
    expect(enterprise.fetch.mock.calls[0][0]).toEqual([1, 2, 3])

    archive.dpd.mockReset().mockResolvedValue(rowsOf(3))
    await user.click(screen.getByRole('button', { name: 'Повторити' }))
    await waitFor(() => expect(screen.queryByText(ARCHIVE_WARNING)).toBeNull())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Excel' })).toBeEnabled())

    // The run already asked the industry for line 3: it is subtracted now
    // without a second industry poll.
    expect(enterprise.fetch).toHaveBeenCalledTimes(1)
    expect(await exportedShares(user, 'ГРС ДПД')).toEqual(share3(dpdIndustry))
  })

})
