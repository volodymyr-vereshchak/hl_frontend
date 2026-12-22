/**
 * «Оновлення даних» and the ДПД counter against a fake server: only `fetch` is
 * replaced, so the error texts of the API client take part.
 */
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateJobStatus } from '@/api/admin'
import { LanguageProvider } from '@/locales/LanguageContext'
import { ru } from '@/locales/ru'
import { uk } from '@/locales/uk'
import { browserStubs } from '@/test/fakeBackend'
import { useAdminNavigation } from '../adminNavigation'
import { ArchiveControls } from './DpdCredentialsTab'
import { UpdateTab } from './UpdateTab'

vi.setConfig({ testTimeout: 30_000 })

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const started = '2026-12-21T10:00:00'
const running: UpdateJobStatus = { status: 'running', started_at: started, lumgs: {} }
const ended = (more: UpdateJobStatus): UpdateJobStatus => ({
  started_at: started,
  finished_at: '2026-12-21T10:00:05',
  ...more,
})

let state: UpdateJobStatus
let answer: () => Response
let posts: string[]
let dpd: object

beforeEach(() => {
  browserStubs()
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  state = { status: 'idle', lumgs: {} }
  answer = () => json(running, 202)
  posts = []
  dpd = { status: 'idle' }
  useAdminNavigation.getState().taken()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = new URL(input, 'http://x').pathname.replace(/^\/api/, '')
      if (init?.method === 'POST') {
        posts.push(path)
        return answer()
      }
      if (path === '/update_data/status') return json(state)
      if (path.startsWith('/lumg'))
        return json([
          { id: 1, name: 'Північний', branch_id: 1 },
          { id: 2, name: 'Південний', branch_id: 1 },
        ])
      if (path === '/enterprise/archive/refresh/status') return json(dpd)
      return json({ detail: 'nf' }, 404)
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const show = (what: ReactNode) =>
  render(
    <MantineProvider env="test">
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <LanguageProvider>{what}</LanguageProvider>
      </QueryClientProvider>
    </MantineProvider>,
  )

async function open() {
  show(<UpdateTab />)
  await screen.findByRole('cell', { name: 'Північний' })
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const rowOf = (name: string) => screen.getByRole('cell', { name }).closest('tr')!

describe('a refusal', () => {
  const noPath = 'Немає жодного активного шляху до даних.'

  it('stays on the page and leads to the paths', async () => {
    answer = () => json({ detail: noPath }, 409)
    await open()
    press(uk.updAll)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(uk.updRefused)
    expect(alert).toHaveTextContent(noPath)
    fireEvent.click(within(alert).getByRole('button', { name: uk.updOpenPaths }))
    expect(useAdminNavigation.getState().tab).toBe('paths')
    expect(screen.getByRole('alert')).toBeInTheDocument()

    answer = () => json(running, 202)
    state = running
    press(uk.updAll)
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('of one ЛУМГ is under its own row', async () => {
    answer = () => json({ detail: 'Такого ЛУМГ немає' }, 404)
    await open()
    press('Оновити Південний')
    const alert = await screen.findByRole('alert')
    expect(posts).toEqual(['/update_data/2'])
    expect(alert).toHaveTextContent('Такого ЛУМГ немає')
    expect(rowOf('Південний').nextElementSibling).toContainElement(alert)
    expect(screen.queryByRole('button', { name: uk.updOpenPaths })).toBeNull()
  })

  it('of the direct update keeps the typed path', async () => {
    answer = () => json({ detail: 'Шляху /x не існує' }, 400)
    await open()
    fireEvent.click(screen.getByRole('combobox', { name: uk.updLumg }))
    fireEvent.click(await screen.findByRole('option', { name: 'Північний' }))
    fireEvent.change(screen.getByLabelText(uk.updPath), { target: { value: '/x' } })
    press(uk.updRun)
    expect(await screen.findByRole('alert')).toHaveTextContent('Шляху /x не існує')
    expect(screen.getByLabelText(uk.updPath)).toHaveValue('/x')
  })

  it('because of another run shows that run', async () => {
    await open()
    state = running
    answer = () => json({ detail: 'x' }, 429)
    press(uk.updAll)
    expect(await screen.findByRole('alert')).toHaveTextContent(uk.updBusy)
    expect(await screen.findByText(uk.updSt_running)).toBeInTheDocument()
  })

  it.each([
    ['a lost connection', () => Promise.reject(new TypeError('Failed to fetch')) as never],
    ['a gateway timeout', () => new Response('<html>', { status: 504 })],
  ])('%s does not mean that nothing was started', async (_, reply) => {
    answer = reply
    await open()
    press(uk.updAll)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(uk.updUnknown)
    expect(alert).toHaveTextContent(uk.updNoAnswer)
    expect(posts).toHaveLength(1)
  })
})

describe('the result', () => {
  const why = `Шлях //10.0.0.5/hostlib/${'dovgyi_'.repeat(30)} недоступний`

  it('partial: counts, words and the whole reason', async () => {
    state = ended({
      status: 'partial',
      lumgs: { 1: 'done', 2: 'error' },
      lumg_errors: { 2: why },
      error: 'Не оновлено ЛУМГ: 1 із 2',
    })
    await open()
    const summary = await screen.findByRole('status')
    expect(summary).toHaveTextContent(uk.updEnd_partial)
    expect(summary).toHaveTextContent('Успішно ЛУМГ: 1 · З помилкою: 1')
    expect(summary).toHaveTextContent(/Завершення: .*21\.12\.2026.*10:00:05/)
    expect(summary).toHaveTextContent('Не оновлено ЛУМГ: 1 із 2')
    expect(rowOf('Північний')).toHaveTextContent(uk.updLumgDone)
    expect(rowOf('Південний')).toHaveTextContent(uk.updSt_error)
    expect(within(rowOf('Південний')).getByText(why)).toBeVisible()
    for (const raw of ['done', 'error', 'partial']) expect(screen.queryByText(raw)).toBeNull()
  })

  it('failures under a plain "done", from a server that gives no reasons yet', async () => {
    state = ended({ status: 'done', lumgs: { 1: 'error', 2: 'error' } })
    await open()
    expect(await screen.findByRole('status')).toHaveTextContent(uk.updEnd_error)
    expect(rowOf('Північний')).toHaveTextContent(uk.updNoReason)
  })

  it('in Russian', async () => {
    localStorage.setItem('hlviewer-language', 'ru')
    state = ended({ status: 'done', lumgs: { 1: 'done', 2: 'done' } })
    await open()
    expect(await screen.findByRole('status')).toHaveTextContent('Успешно ЛУМГ: 2 · С ошибкой: 0')
    expect(rowOf('Північний')).toHaveTextContent(ru.updLumgDone)
  })

  it('of a run over before the first look', async () => {
    state = ended({ status: 'done', finished_at: '2026-12-20T09:00:00', lumgs: { 1: 'done' } })
    await open()
    await screen.findByText(/20\.12\.2026/)
    answer = () => {
      state = ended({ status: 'error', lumgs: { 1: 'error' }, lumg_errors: { 1: 'Немає доступу' } })
      return json(running, 202)
    }
    press(uk.updAll)
    expect(await screen.findByText('Немає доступу')).toBeVisible()
    expect(screen.getByRole('status')).toHaveTextContent(uk.updEnd_error)
    expect(screen.getByRole('status')).toHaveTextContent(/Завершення: .*21\.12\.2026/)
  })

  it('of a run that the first look still finds running', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await open()
    state = { ...running, lumg_id: 2, lumgs: { 2: 'running' } }
    press('Оновити Південний')
    const now = await screen.findByText('Опрацьовано ЛУМГ: 0 із 1')
    expect(now.closest('[role=status]')).toHaveTextContent('Запускалося лише для ЛУМГ «Південний»')
    expect(screen.getByRole('button', { name: uk.updAll })).toBeDisabled()
    state = ended({ status: 'done', lumg_id: 2, lumgs: { 2: 'done' } })
    await act(() => vi.advanceTimersByTimeAsync(2500))
    expect(await screen.findByText(uk.updEnd_done)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: uk.updAll })).toBeEnabled()
  })
})

describe('the ДПД counter', () => {
  it('counts requests, and devices where the server gives them', async () => {
    dpd = { status: 'running', progress_done: 730, progress_total: 19866, progress_devices: 509 }
    show(<ArchiveControls />)
    expect(await screen.findByText('730 / 19866 запитів до ДПД · приладів: 509')).toBeVisible()
    expect(screen.getByText(uk.dpdReqHint)).toBeVisible()
  })

  it('names no devices without them', async () => {
    dpd = { status: 'running', progress_done: 1, progress_total: 4 }
    show(<ArchiveControls />)
    expect(await screen.findByText('1 / 4 запитів до ДПД')).toBeVisible()
  })
})
