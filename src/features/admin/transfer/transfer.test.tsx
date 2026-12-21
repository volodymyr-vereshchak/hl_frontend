/**
 * Branch transfer against a fake server: `fetch` is the only thing replaced, so
 * the API client with its re-login and error texts takes part.
 */
import { MantineProvider } from '@mantine/core'
import { Notifications, notifications } from '@mantine/notifications'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BranchImportReport, TransferConflict } from '@/api/admin'
import { setSessionHandlers } from '@/lib/apiClient'
import { LanguageProvider } from '@/locales/LanguageContext'
import { ru } from '@/locales/ru'
import { uk } from '@/locales/uk'
import { browserStubs } from '@/test/fakeBackend'
import { BranchTransferTab } from '../tabs/BranchTransferTab'
import { ENTITIES, FIELDS } from './transferText'
import { renamesIn } from './warnings'

// Whole screens searched by role: slow on a busy machine, not wrong.
vi.setConfig({ testTimeout: 30_000 })
configure({ asyncUtilTimeout: 8_000 })

// ── The fake server ─────────────────────────────────────────────────────────

interface Call {
  path: string
  query: URLSearchParams
  form: Record<string, unknown>
  json: unknown
}
type Reply = Partial<BranchImportReport> | Response | Error | Promise<Response>

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const base: BranchImportReport = {
  branch_name: 'Дніпровська філія',
  matched_by: 'uid',
  branch_id: 1,
  dry_run: true,
  mode: 'update',
  created: {},
  updated: {},
  removed: {},
  matched: {},
  changes: [],
  created_rows: [],
  removed_rows: [],
  local_only: {},
  conflicts: [],
  new_lumgs: [],
  unmatched_lumgs: [],
  warnings: [],
  errors: [],
  notes: {},
  dpd_requests: null,
  snapshot_id: null,
  fingerprint: null,
  applied: false,
}

const renamed: Partial<BranchImportReport> = {
  updated: { gas_volume_line: 1 },
  changes: [
    {
      entity: 'gas_volume_line',
      id: 5,
      label: 'ГРС Північна (ЛУМГ 1 / 3 / 1)',
      matched_by: 'uid',
      fields: [{ field: 'name', old: 'Випадкова назва', new: 'ГРС Північна', secret: false }],
    },
  ],
}

const conflict: TransferConflict = {
  key: 'enterprise:abc',
  entity: 'enterprise',
  label: 'ТОВ Зоря (№77)',
  reason: 'ambiguous',
  message: 'Підприємство «ТОВ Зоря»: за коректорами підходить кілька рядків.',
  blocking: true,
  can_create: true,
  can_confirm: false,
  candidates: [
    { id: 31, label: 'ТОВ Зоря (№77)', matched_by: 'corrector', details: '№77 ОЕ-22 кан.0' },
    { id: 32, label: 'Зоря-2 (№77)', matched_by: 'history', details: '№77, №78' },
  ],
}

let calls: Call[]
/** Answers to the imports, in turn; the last one repeats. */
let replies: ((call: Call) => Reply)[]
let snapshots: unknown[]
let me: () => Response
let client: QueryClient

const transfers = () => calls.filter((c) => /config-import|apply$/.test(c.path))
const applied = () => transfers().filter((c) => c.query.get('dry_run') === 'false')

async function serve(input: string, init?: RequestInit): Promise<Response> {
  const url = new URL(input, 'http://x')
  const path = url.pathname.replace(/^\/api/, '')
  const form: Record<string, unknown> = {}
  if (init?.body instanceof FormData) {
    for (const [k, v] of init.body.entries()) form[k] = v
    // A form with a JSON content type cannot be read by the server.
    expect(new Headers(init.headers).has('content-type')).toBe(false)
  }
  const call = {
    path,
    query: url.searchParams,
    form,
    json: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
  }
  calls.push(call)
  if (path === '/auth/me') return me()
  if (path === '/grmu_branch/')
    return json([
      { id: 1, name: 'Дніпровська філія' },
      { id: 2, name: 'Одеська філія' },
    ])
  if (path === '/device-catalog/corector-types/')
    return json([{ id: 4, manufacturer_id: 1, model_name: 'Універсал-02', type_dev: 2 }])
  if (path.endsWith('/config-snapshots')) return json(snapshots)
  if (/config-import|apply$/.test(path)) {
    const reply = replies.length > 1 ? replies.shift()! : replies[0]
    const r = reply(call)
    if (r instanceof Error) throw r
    if (r instanceof Response || r instanceof Promise) return r
    const dry = call.query.get('dry_run') === 'true'
    const mode = path.endsWith('apply') ? 'undo' : call.query.get('mode')
    const open = r.errors?.length || r.conflicts?.some((c) => c.blocking)
    const fingerprint = open ? null : `print of ${transfers().length}`
    return json({ ...base, dry_run: dry, mode, applied: !dry, fingerprint, ...r })
  }
  return json({ detail: 'nf' }, 404)
}

const lost = () => new TypeError('Failed to fetch')

beforeEach(() => {
  browserStubs()
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  calls = []
  replies = [() => renamed]
  snapshots = []
  me = () => json({ id: 1 })
  vi.stubGlobal('fetch', vi.fn(serve))
})
afterEach(() => {
  cleanup()
  notifications.clean()
  setSessionHandlers()
  vi.unstubAllGlobals()
})

// ── Steps ───────────────────────────────────────────────────────────────────

function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } })
  render(
    <MantineProvider env="test">
      <Notifications />
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <BranchTransferTab />
        </LanguageProvider>
      </QueryClientProvider>
    </MantineProvider>,
  )
}

async function pick(name = 'dnipro.json', body = '{"a":1}') {
  fireEvent.change(screen.getByLabelText(uk.btFile), {
    target: { files: [new File([body], name, { type: 'application/json' })] },
  })
  await screen.findByText(name)
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const press = (name: string | RegExp) => fireEvent.click(button(name))
const settled = () => waitFor(() => expect(screen.queryByText(uk.btPreviewing)).toBeNull())

async function preview() {
  const before = transfers().length
  press(uk.btPreview)
  await waitFor(() => expect(transfers().length).toBeGreaterThan(before))
  await settled()
}

async function openAndPreview() {
  open()
  await pick()
  await preview()
}

/** The confirmation is a dialog of its own: its button has the same name. */
async function confirm(name = uk.btApply) {
  fireEvent.click(screen.getAllByRole('button', { name })[0])
  const dialog = await screen.findByRole('dialog')
  return { dialog, go: () => fireEvent.click(within(dialog).getByRole('button', { name })) }
}

describe('the preview', () => {
  it('asks nothing of the server until it is wanted, and then only a dry run', async () => {
    open()
    expect(button(uk.btPreview)).toBeDisabled()
    await pick()
    expect(transfers()).toHaveLength(0)
    expect(screen.queryByRole('button', { name: uk.btApply })).toBeNull()

    await preview()
    const [call] = transfers()
    expect(call.query.get('dry_run')).toBe('true')
    expect(call.query.get('mode')).toBe('update')
    expect(call.query.has('target_branch_id')).toBe(false)
    expect(call.query.has('create_new')).toBe(false)
    expect((call.form.file as File).name).toBe('dnipro.json')

    expect(screen.getByText('Випадкова назва')).toBeInTheDocument()
    expect(screen.getByText('ГРС Північна')).toBeInTheDocument()
    expect(button(uk.btApply)).toBeEnabled()
    expect(applied()).toHaveLength(0)
  })

  it('counts again after another mode, branch or file', async () => {
    await openAndPreview()
    expect(button(uk.btApply)).toBeEnabled()

    fireEvent.click(screen.getByRole('radio', { name: uk.btMode_restore }))
    expect(screen.queryByRole('button', { name: uk.btApply })).toBeNull()
    await preview()
    expect(transfers().at(-1)!.query.get('mode')).toBe('restore')
    expect(button(uk.btApply)).toBeEnabled()

    fireEvent.click(screen.getByRole('combobox', { name: uk.btTarget }))
    fireEvent.click(await screen.findByRole('option', { name: 'Одеська філія' }))
    expect(screen.queryByRole('button', { name: uk.btApply })).toBeNull()
    await preview()
    expect(transfers().at(-1)!.query.get('target_branch_id')).toBe('2')

    await pick('other.json')
    expect(screen.queryByRole('button', { name: uk.btApply })).toBeNull()
    expect(applied()).toHaveLength(0)
  })

  it('can ask for a new branch', async () => {
    open()
    await pick()
    fireEvent.click(screen.getByRole('combobox', { name: uk.btTarget }))
    fireEvent.click(await screen.findByRole('option', { name: uk.btCreateBranch }))
    replies = [() => ({ branch_id: 900, matched_by: 'new', created: { grmu_branch: 1 } })]
    await preview()
    expect(transfers()[0].query.get('create_new')).toBe('true')
    const { dialog } = await confirm()
    expect(dialog).toHaveTextContent(uk.btTarget_new)
    expect(dialog).toHaveTextContent(uk.btNoUndoForNew)
  })

  it('is refused when the server does not know the modes', async () => {
    const old: Partial<BranchImportReport> = { ...base }
    delete old.mode
    replies = [() => json(old)]
    await openAndPreview()
    expect(screen.getByRole('alert')).toHaveTextContent(uk.btProblem_unknown)
    expect(screen.queryByRole('button', { name: uk.btApply })).toBeNull()
  })

  it('never shows a password, not even one the server should not have sent', async () => {
    replies = [
      () => ({
        updated: { poll_device: 1 },
        changes: [
          {
            entity: 'poll_device',
            id: 1,
            label: 'ТОВ Зоря',
            matched_by: 'key',
            fields: [
              { field: 'device_password', old: null, new: null, secret: true },
              { field: 'write_password', old: 'old-secret', new: 'new-secret', secret: false },
            ],
          },
        ],
      }),
    ]
    await openAndPreview()
    expect(screen.getAllByText(uk.btSecretChanges)).toHaveLength(2)
    expect(document.body.textContent).not.toMatch(/old-secret|new-secret/)
  })

  it('calls nothing by its technical name', async () => {
    replies = [
      () => ({
        updated: { future_table: 1, dpd_line_device: 1, enterprise_device: 1 },
        created: { gas_volume_line: 12 },
        created_rows: [{ entity: 'gas_volume_line', label: 'Нова лінія' }],
        changes: [
          {
            entity: 'future_table',
            id: 1,
            label: 'щось',
            matched_by: 'future_how',
            fields: [{ field: 'future_column', old: true, new: false, secret: false }],
          },
          {
            entity: 'dpd_line_device',
            id: 2,
            label: 'Лінія ДПД',
            matched_by: 'key',
            fields: [{ field: 'corector_type_id', old: 4, new: 99, secret: false }],
          },
          {
            entity: 'enterprise_device',
            id: 3,
            label: 'ТОВ',
            matched_by: 'key',
            fields: [{ field: 'removed_at', old: null, new: '2026-05-04T09:30:00', secret: false }],
          },
        ],
      }),
    ]
    await openAndPreview()
    const text = document.body.textContent!
    expect(text).not.toMatch(/future_|corector_type|removed_at|dpd_line_device|gas_volume/)
    expect(text).toContain(uk.btField_other)
    await screen.findByText('Універсал-02')
    expect(screen.getByText(uk.btUnknownModel)).toBeInTheDocument()
    expect(screen.getByText(uk.btStillFitted)).toBeInTheDocument()
    expect(screen.getByText('04.05.2026 09:30')).toBeInTheDocument()
    // The lines of a created tree are only counted by the server.
    expect(text).toContain(uk.btUnnamedCreated.replace('{n}', '11'))
  })
})

describe('conflicts', () => {
  const asks = () => ({ applied: false, conflicts: [conflict] })

  it('block although `errors` is empty', async () => {
    replies = [asks]
    await openAndPreview()
    expect(screen.getByText(uk.btConflictsTitle.replace('{n}', '1'))).toBeInTheDocument()
    expect(button(uk.btApply)).toBeDisabled()
    // An empty list here would read as «nothing differs».
    expect(screen.queryByText(uk.btNoChanges)).toBeNull()
    expect(screen.getByText(uk.btListsLater)).toBeInTheDocument()
    expect(screen.getByText(/№77 ОЕ-22 кан\.0/)).toBeInTheDocument()
  })

  it('are answered, previewed again and only then applied', async () => {
    replies = [asks, () => renamed]
    await openAndPreview()
    fireEvent.click(screen.getByRole('radio', { name: 'Зоря-2 (№77)' }))
    expect(screen.queryByRole('button', { name: uk.btApply })).toBeNull()
    expect(screen.getByText(uk.btStale)).toBeInTheDocument()

    press(uk.btPreviewWithAnswers)
    await waitFor(() => expect(button(uk.btApply)).toBeEnabled())
    const sent = { 'enterprise:abc': { use: 32 } }
    expect(JSON.parse(transfers()[1].form.decisions as string)).toEqual(sent)

    const { go } = await confirm()
    go()
    await screen.findAllByText(uk.btImportDone)
    expect(JSON.parse(applied()[0].form.decisions as string)).toEqual(sent)
  })

  it('may be answered with a new row, and the answer taken back', async () => {
    replies = [asks, () => renamed, asks]
    await openAndPreview()
    fireEvent.click(screen.getByRole('radio', { name: uk.btCreateNew }))
    press(uk.btPreviewWithAnswers)
    await waitFor(() => expect(button(uk.btApply)).toBeEnabled())
    expect(JSON.parse(transfers()[1].form.decisions as string)).toEqual({
      'enterprise:abc': { create: true },
    })

    press(uk.btTakeBackNamed.replace('{name}', conflict.label))
    expect(screen.queryByRole('button', { name: uk.btApply })).toBeNull()
    press(uk.btPreviewWithAnswers)
    await screen.findByText(uk.btListsLater)
    expect(transfers()[2].form).not.toHaveProperty('decisions')
  })

  it('offer a new row only where the server allows it', async () => {
    replies = [
      () => ({
        conflicts: [
          { ...conflict, can_create: false },
          { ...conflict, key: 'b', label: 'Друге', can_create: false, candidates: [] },
        ],
      }),
    ]
    await openAndPreview()
    expect(screen.queryByRole('radio', { name: uk.btCreateNew })).toBeNull()
    expect(screen.getByText(uk.btNoWayOut)).toBeInTheDocument()
  })

  it('a hidden archive needs an agreement that nobody gave in advance', async () => {
    const hidden: TransferConflict = {
      ...conflict,
      key: 'archive_hidden:31',
      reason: 'archive_hidden',
      message: 'частина архіву коректорів №77 не показуватиметься в жодній точці.',
      can_create: false,
      can_confirm: true,
      candidates: [],
    }
    replies = [
      () => ({ conflicts: [hidden] }),
      () => ({ ...renamed, conflicts: [{ ...hidden, blocking: false }] }),
    ]
    await openAndPreview()
    const box = screen.getByRole('checkbox', { name: uk.btAgreeHidden })
    expect(box).not.toBeChecked()
    expect(screen.getByText(uk.btArchiveHidden)).toBeInTheDocument()
    expect(screen.queryByText(uk.btNoWayOut)).toBeNull()
    expect(button(uk.btApply)).toBeDisabled()

    // Taken back before the preview, it is as if never given.
    fireEvent.click(box)
    fireEvent.click(box)
    expect(box).not.toBeChecked()
    expect(button(uk.btApply)).toBeDisabled()

    fireEvent.click(box)
    press(uk.btPreviewWithAnswers)
    await waitFor(() => expect(button(uk.btApply)).toBeEnabled())
    expect(JSON.parse(transfers()[1].form.decisions as string)).toEqual({
      'archive_hidden:31': { confirm: true },
    })
    const { dialog } = await confirm()
    expect(dialog).toHaveTextContent(uk.btNumHidden.replace('{n}', '1'))
  })

  it.each(['path_kept', 'card_elsewhere', 'line_differs'])(
    '%s is only a notice',
    async (reason) => {
      const notice = { ...conflict, reason, blocking: false, can_create: false, candidates: [] }
      replies = [() => ({ ...renamed, conflicts: [notice] })]
      await openAndPreview()
      const name = (uk as Record<string, string>)[`btReason_${reason}`]
      expect(screen.getByText(new RegExp(name))).toBeInTheDocument()
      expect(button(uk.btApply)).toBeEnabled()
    },
  )

  it('that do not block are information', async () => {
    replies = [
      () => ({
        ...renamed,
        conflicts: [
          { ...conflict, reason: 'uid_taken', blocking: false, can_create: false, candidates: [] },
        ],
      }),
    ]
    await openAndPreview()
    expect(screen.getByText(uk.btNotes)).toBeInTheDocument()
    expect(button(uk.btApply)).toBeEnabled()
  })

  it('errors block as before', async () => {
    replies = [() => ({ errors: ['ЛУМГ «А» зустрічається у файлі двічі'] })]
    await openAndPreview()
    expect(screen.getByText('ЛУМГ «А» зустрічається у файлі двічі')).toBeInTheDocument()
    expect(button(uk.btApply)).toBeDisabled()
  })

  it('a renamed ЛУМГ can be pointed at the one here, and back', async () => {
    replies = [
      () => ({ new_lumgs: ['Новий ЛУМГ'], unmatched_lumgs: [{ id: 9, name: 'Старий ЛУМГ' }] }),
      () => renamed,
    ]
    await openAndPreview()
    fireEvent.click(screen.getByRole('combobox', { name: 'Новий ЛУМГ' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Старий ЛУМГ' }))
    press(uk.btPreviewWithAnswers)
    await waitFor(() => expect(transfers()).toHaveLength(2))
    await settled()
    expect(JSON.parse(transfers()[1].form.lumg_map as string)).toEqual({ 'Новий ЛУМГ': 9 })
    // The report no longer lists either of them; the choice stays on the screen.
    expect(screen.getByRole('combobox', { name: 'Новий ЛУМГ' })).toHaveValue('Старий ЛУМГ')
  })
})

describe('applying', () => {
  it('names the branch, the mode and the numbers first', async () => {
    replies = [
      () => ({
        ...renamed,
        branch_name: 'Нова назва',
        removed: { gas_route_member: 3 },
        created: { gas_volume_line: 7 },
      }),
    ]
    open()
    await pick()
    fireEvent.click(screen.getByRole('radio', { name: uk.btMode_restore }))
    await preview()
    const { dialog } = await confirm()
    expect(dialog).toHaveTextContent('«Дніпровська філія» → «Нова назва»')
    expect(dialog).toHaveTextContent(uk.btMode_restore)
    expect(dialog).toHaveTextContent('Змінених записів: 1')
    expect(dialog).toHaveTextContent('Створених записів: 7')
    expect(dialog).toHaveTextContent('Видалених записів: 3')
    expect(applied()).toHaveLength(0)

    fireEvent.click(within(dialog).getByRole('button', { name: uk.btCancel }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(applied()).toHaveLength(0)
  })

  it('sends one import for a double click, exactly as previewed', async () => {
    let release!: (r: Response) => void
    replies = [() => renamed, () => new Promise<Response>((r) => (release = r))]
    await openAndPreview()
    const { go } = await confirm()
    act(() => {
      go()
      go()
    })
    await screen.findByText(uk.btApplying)
    expect(applied()).toHaveLength(1)
    expect(button(uk.btPreview)).toBeDisabled()
    expect(screen.queryByText(uk.btImportDone)).toBeNull()
    const [seen, sent] = transfers()
    expect([...sent.query].filter(([k]) => k !== 'dry_run')).toEqual(
      [...seen.query].filter(([k]) => k !== 'dry_run'),
    )
    expect(await (sent.form.file as File).text()).toBe('{"a":1}')

    await act(async () => release(json({ ...base, ...renamed, dry_run: false, applied: true })))
    await screen.findAllByText(uk.btImportDone)
    // No snapshot, no undo.
    expect(screen.queryByRole('button', { name: uk.btUndo })).toBeNull()
    // And nothing to apply a second time.
    expect(screen.queryByRole('button', { name: uk.btApply })).toBeNull()
  })

  it('makes every cached screen fetch its names again', async () => {
    await openAndPreview()
    const keys = [['tree'], ['report-lines', 1], ['admin', 'lines'], ['enterprise', 'mappings']]
    for (const key of keys) client.setQueryData(key, [])
    const { go } = await confirm()
    go()
    await screen.findAllByText(uk.btImportDone)
    for (const key of keys) expect(client.getQueryState(key)!.isInvalidated, String(key)).toBe(true)
  })

  it('sends the fingerprint of the preview, and never with a preview', async () => {
    await openAndPreview()
    await preview()
    ;(await confirm()).go()
    await screen.findAllByText(uk.btImportDone)
    expect(transfers().map((c) => c.form.fingerprint)).toEqual([undefined, undefined, 'print of 2'])
  })

  it('cannot apply a preview without a fingerprint', async () => {
    replies = [() => ({ ...renamed, fingerprint: null })]
    await openAndPreview()
    expect(screen.queryByRole('button', { name: uk.btApply })).toBeNull()
    expect(screen.getByRole('alert')).toHaveTextContent(uk.btProblem_unknown)
  })

  it('an outdated preview keeps the answers and asks for a new one', async () => {
    const text = uk.btProblem_preview_outdated
    replies = [
      () => ({ conflicts: [conflict] }),
      () => renamed,
      () => json({ detail: 'x', code: 'preview_outdated' }, 409),
      () => renamed,
    ]
    await openAndPreview()
    fireEvent.click(screen.getByRole('radio', { name: 'Зоря-2 (№77)' }))
    press(uk.btPreviewWithAnswers)
    await waitFor(() => expect(button(uk.btApply)).toBeEnabled())
    ;(await confirm()).go()

    expect(await screen.findByText(text)).toBeInTheDocument()
    // The browser may have sent it twice, and the first may have been written.
    expect(screen.getByText(uk.btNotAppliedNow)).toBeInTheDocument()
    expect(screen.queryByText(uk.btNotApplied)).toBeNull()
    expect(button(uk.btShowSaved)).toBeEnabled()
    expect(screen.queryByRole('button', { name: uk.btApply })).toBeNull()
    expect(screen.getByText('Зоря-2 (№77)')).toBeInTheDocument()

    press(uk.btPreviewOnceMore)
    await waitFor(() => expect(button(uk.btApply)).toBeEnabled())
    expect(screen.queryByText(text)).toBeNull()
    ;(await confirm()).go()
    await waitFor(() => expect(applied()).toHaveLength(2))
    expect(applied()[1].form.fingerprint).toBe('print of 4')
    expect(JSON.parse(applied()[1].form.decisions as string)).toEqual({
      'enterprise:abc': { use: 32 },
    })
  })

  it('503 with an unknown result: says it, repeats nothing, shows the saved states', async () => {
    const text = uk.btUnclearSaving
    replies = [() => renamed, () => json({ detail: 'x', code: 'result_unknown' }, 503)]
    await openAndPreview()
    client.setQueryData(['admin', 'branch-snapshots', 1], [])
    ;(await confirm()).go()
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.getByText(uk.btNotRepeated)).toBeInTheDocument()
    expect(screen.queryByText(uk.btNotApplied)).toBeNull()
    expect(screen.queryByText(uk.btImportDone)).toBeNull()
    expect(screen.queryByRole('button', { name: uk.btApply })).toBeNull()
    expect(applied()).toHaveLength(1)

    snapshots = [
      { id: 5, branch_id: 1, created_at: '2026-12-21T09:00:00', created_by: 'olena', reason: 'x' },
    ]
    press(uk.btShowSaved)
    expect(await screen.findByText('olena')).toBeInTheDocument()
  })

  it.each([
    ['import_running', 409],
    ['db_busy', 409],
    ['connection_lost', 503],
  ] as const)(
    '%s changed nothing, and the same preview may be tried again',
    async (code, status) => {
      const text = uk[`btProblem_${code}`]
      replies = [() => renamed, () => json({ detail: 'x', code }, status), () => renamed]
      await openAndPreview()
      client.setQueryData(['admin', 'branch-snapshots', 1], [])
      ;(await confirm()).go()
      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(
        screen.getByText(code === 'import_running' ? uk.btNotAppliedNow : uk.btNotApplied),
      ).toBeInTheDocument()
      expect(screen.queryByText(uk.btUnclearTitle)).toBeNull()
      expect(applied()).toHaveLength(1)
      expect(screen.queryByRole('button', { name: uk.btPreviewOnceMore })).toBeNull()

      ;(await confirm()).go()
      await screen.findAllByText(uk.btImportDone)
      expect(applied().map((c) => c.form.fingerprint)).toEqual(['print of 1', 'print of 1'])
      expect(screen.queryByText(text)).toBeNull()
    },
  )

  it('shows the requests to ДПД beside the button and in the confirmation', async () => {
    const said = 'Після імпорту планувальник запитуватиме в ДПД добові архіви: 40.'
    replies = [
      () => ({
        ...renamed,
        warnings: [...Array.from({ length: 30 }, (_, i) => `№${i}`), said],
        dpd_requests: {
          correctors: 40,
          without_archive: 7,
          since: '2025-01-01',
          lines: 3,
          lines_without_archive: 0,
          lines_since: null,
        },
      }),
    ]
    await openAndPreview()
    expect(screen.queryByText(said)).toBeNull()
    const asks =
      'коректори активних точок обліку: 40; без збереженого архіву: 7 — їх буде запитано з ' +
      '01.01.2025; решту — від останнього збереженого запису'
    expect(screen.getByText(asks)).toBeVisible()
    expect(
      screen.getByText('коректори на активних лініях ДПД: 3; від останнього збереженого запису'),
    ).toBeVisible()
    // No warning waits behind a button.
    expect(screen.getByText('№29')).toBeVisible()
    const { dialog } = await confirm()
    expect(dialog).toHaveTextContent(asks)
    expect(dialog).toHaveTextContent('Застережень у перегляді: 30.')
  })

  it('lists the names that would change, one under another', async () => {
    const text = (rest: string) =>
      'Точки обліку, знайдені лише за коректорами, отримають назву з файлу: ' +
      `«ТОВ «Агро», цех» → «ТОВ «Нива»», «Б» → «В»${rest}. Перевірте цей список.`
    const clash = 'Коректор №5: «А», «Б» (так записано у файлі, перенесено без змін).'
    replies = [
      () => ({ ...renamed, warnings: [text(' … (усього 63, решта — у списку змін)'), clash] }),
    ]
    await openAndPreview()
    expect(screen.getByText(`${uk.btRenames}: 63`)).toBeVisible()
    expect(screen.getByText('ТОВ «Нива»')).toBeVisible()
    expect(screen.getByText('В').parentElement).toHaveTextContent('Б → В')
    expect(screen.getByText(clash)).toBeVisible()
    expect(renamesIn(text(''))).toMatchObject({ total: 2, after: 'Перевірте цей список.' })
    expect(renamesIn(clash)).toBeNull()
  })

  it('a refusal after the preview is not a success', async () => {
    replies = [() => renamed, () => ({ applied: false, conflicts: [conflict] })]
    await openAndPreview()
    ;(await confirm()).go()
    expect(await screen.findByText(uk.btTurnedDown)).toBeInTheDocument()
    expect(button(uk.btApply)).toBeDisabled()
    expect(screen.queryByText(uk.btImportDone)).toBeNull()
  })

  it.each([
    ['400', json({ detail: 'База відхилила імпорт: IntegrityError' }, 400), /База відхилила/],
    ['403', json({ detail: 'x' }, 403), uk.btProblem_forbidden],
  ])('%s: nothing was written, and a new preview is needed', async (_, response, text) => {
    replies = [() => renamed, () => response]
    await openAndPreview()
    ;(await confirm()).go()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(uk.btNotApplied)
    expect(alert).toHaveTextContent(text)
    expect(screen.queryByRole('button', { name: uk.btApply })).toBeNull()
    expect(screen.queryByText(uk.btImportDone)).toBeNull()
    expect(applied()).toHaveLength(1)
  })

  it.each([
    ['a lost connection', () => lost()],
    ['a gateway timeout', () => new Response('<html>', { status: 504 })],
    ['a server error', () => json({ detail: 'x' }, 500)],
    ['a refusal without a code', () => json({ detail: 'нічого не змінено' }, 503)],
    ['a cut answer', () => new Response('{"applied": tr', { status: 200 })],
    [
      'an empty answer',
      () => new Response(null, { status: 200, headers: { 'content-length': '0' } }),
    ],
  ])('%s leaves it unknown until the next preview', async (_, reply) => {
    replies = [() => renamed, reply, () => lost(), () => ({})]
    await openAndPreview()
    client.setQueryData(['tree'], [])
    ;(await confirm()).go()
    await waitFor(() => expect(screen.getAllByText(uk.btUnclearTitle).length).toBeGreaterThan(0))
    expect(screen.getByText(uk.btUnclearText)).toBeInTheDocument()
    expect(screen.queryByText(uk.btImportDone)).toBeNull()
    expect(screen.queryByText(uk.btNotApplied)).toBeNull()
    expect(screen.queryByRole('button', { name: uk.btApply })).toBeNull()
    // A POST is never repeated by itself.
    expect(applied()).toHaveLength(1)
    // It may have gone through.
    expect(client.getQueryState(['tree'])!.isInvalidated).toBe(true)

    // A preview that failed as well answers nothing.
    await preview()
    expect(screen.getByText(uk.btUnclearText)).toBeInTheDocument()
    await preview()
    expect(screen.queryByText(uk.btUnclearText)).toBeNull()
    expect(screen.getByText(uk.btNoChanges)).toBeInTheDocument()
  })

  const over = () => json({ detail: 'Not authenticated' }, 401)

  it('an expired session is renewed and the import sent again', async () => {
    replies = [() => renamed, over, () => renamed]
    await openAndPreview()
    ;(await confirm()).go()
    await screen.findAllByText(uk.btImportDone)
    expect(applied()).toHaveLength(2)
  })

  it('a session that cannot be renewed is not a success', async () => {
    const ended = vi.fn()
    setSessionHandlers({ onSessionLost: ended })
    me = over
    replies = [() => renamed, over]
    await openAndPreview()
    ;(await confirm()).go()
    // On the screen and as a notice over the login form.
    await waitFor(() => expect(screen.getAllByText(uk.btProblem_session)).toHaveLength(2))
    expect(screen.getAllByText(uk.btNotApplied)).toHaveLength(2)
    expect(ended).toHaveBeenCalledWith('expired')
    expect(applied()).toHaveLength(1)
  })
})

describe('undo and the saved states', () => {
  const saved = {
    id: 70,
    branch_id: 1,
    created_at: '2026-12-16T14:20:05.123',
    created_by: 'ivanenko',
    reason: 'Перед імпортом файлу «Дніпровська філія» від 2026-12-15T08:30:11.52 (оновлення)',
    bundle_version: 2,
  }

  it('an import is undone through the same preview and confirmation', async () => {
    snapshots = [saved]
    replies = [
      () => renamed,
      () => ({ ...renamed, snapshot_id: 70 }),
      () => ({ ...renamed, matched_by: 'snapshot' }),
      () => ({ ...renamed, matched_by: 'snapshot', snapshot_id: 71 }),
    ]
    await openAndPreview()
    ;(await confirm()).go()
    fireEvent.click(await screen.findByRole('button', { name: uk.btUndo }))

    await waitFor(() => expect(transfers()).toHaveLength(3))
    expect(transfers()[2].path).toBe('/grmu_branch/1/config-snapshots/70/apply')
    expect(transfers()[2].query.get('dry_run')).toBe('true')
    const panel = await screen.findByRole('tabpanel')
    await waitFor(() =>
      expect(within(panel).getByRole('button', { name: uk.btReturn })).toBeEnabled(),
    )
    fireEvent.click(within(panel).getByRole('button', { name: uk.btReturn }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent(uk.btMode_undo)
    expect(applied()).toHaveLength(1)
    fireEvent.click(within(dialog).getByRole('button', { name: uk.btReturn }))
    await screen.findAllByText(uk.btUndoDone)
    expect(applied()).toHaveLength(2)
    expect(screen.getByRole('button', { name: uk.btUndoUndo })).toBeInTheDocument()
  })

  it('lists date, author and reason, and passes the decisions', async () => {
    snapshots = [saved]
    replies = [() => ({ conflicts: [conflict] }), () => renamed]
    open()
    fireEvent.click(screen.getByRole('tab', { name: uk.btTabSaved }))
    fireEvent.click(await screen.findByRole('combobox', { name: uk.btBranch }))
    fireEvent.click(await screen.findByRole('option', { name: 'Дніпровська філія' }))
    expect(await screen.findByText('16.12.2026 14:20')).toBeInTheDocument()
    expect(screen.getByText('ivanenko')).toBeInTheDocument()
    expect(
      screen.getByText('Перед імпортом файлу «Дніпровська філія» від 15.12.2026 08:30 (оновлення)'),
    ).toBeInTheDocument()

    press(uk.btReturnTo.replace('{date}', '16.12.2026 14:20'))
    fireEvent.click(await screen.findByRole('radio', { name: 'ТОВ Зоря (№77)' }))
    press(uk.btPreviewWithAnswers)
    await waitFor(() => expect(transfers()).toHaveLength(2))
    const decisions = { 'enterprise:abc': { use: 31 } }
    expect(transfers()[1].json).toEqual({ decisions })
    expect(applied()).toHaveLength(0)

    await waitFor(() => expect(button(uk.btReturn)).toBeEnabled())
    ;(await confirm(uk.btReturn)).go()
    await screen.findAllByText(uk.btUndoDone)
    expect(applied()[0].json).toEqual({ decisions, fingerprint: 'print of 2' })
  })

  it('an import makes the previews of the saved states old', async () => {
    snapshots = [saved]
    open()
    fireEvent.click(screen.getByRole('tab', { name: uk.btTabSaved }))
    fireEvent.click(await screen.findByRole('combobox', { name: uk.btBranch }))
    fireEvent.click(await screen.findByRole('option', { name: 'Дніпровська філія' }))
    fireEvent.click(await screen.findByRole('button', { name: /від 16\.12/ }))
    await waitFor(() => expect(button(uk.btReturn)).toBeEnabled())

    fireEvent.click(screen.getByRole('tab', { name: uk.btTabImport }))
    await pick()
    await preview()
    ;(await confirm()).go()
    await screen.findAllByText(uk.btImportDone)
    fireEvent.click(screen.getByRole('tab', { name: uk.btTabSaved }))
    await screen.findByText('ivanenko')
    expect(screen.queryByRole('button', { name: uk.btReturn })).toBeNull()
  })
})

describe('a report of 1300 rows', () => {
  const big: Partial<BranchImportReport> = {
    updated: { gas_volume_line: 900, enterprise: 400 },
    changes: Array.from({ length: 1300 }, (_, i) => ({
      entity: i < 900 ? 'gas_volume_line' : 'enterprise',
      id: i,
      label: `Запис ${i}`,
      matched_by: 'uid',
      fields: [{ field: 'name', old: `Колишній ${i}`, new: `Запис ${i}`, secret: false }],
    })),
  }

  it('is collapsed, paged and searched by the old name too', async () => {
    replies = [() => big]
    await openAndPreview()
    const section = screen.getByRole('region', { name: uk.btSection_changed })
    expect(within(section).queryAllByRole('row')).toHaveLength(0)

    fireEvent.click(within(section).getByRole('button', { name: /^Лінії/ }))
    expect(within(section).getAllByRole('row')).toHaveLength(50)

    fireEvent.change(screen.getByLabelText(uk.btSearch), { target: { value: 'КОЛИШНІЙ 1234' } })
    await waitFor(() => expect(screen.getByText('Запис 1234', { selector: 'td' })).toBeVisible())
    expect(within(section).getAllByRole('row')).toHaveLength(1)
    expect(within(section).getByText('1 з 400')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(uk.btSearch), { target: { value: 'немає такого' } })
    expect(await screen.findByText(uk.btNothingFound)).toBeInTheDocument()
  })
})

describe('the words', () => {
  const dict = { uk: uk as Record<string, string>, ru: ru as Record<string, string> }
  const keys = [...new Set([...Object.keys(uk), ...Object.keys(ru)])].filter((k) =>
    /^bt[A-Z]/.test(k),
  )

  it('exist in both languages with the same places for values', () => {
    const places = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
    expect(keys.length).toBeGreaterThan(200)
    for (const key of keys) {
      expect(dict.uk[key], `uk.${key}`).toBeTruthy()
      expect(dict.ru[key], `ru.${key}`).toBeTruthy()
      expect(places(dict.uk[key]), key).toEqual(places(dict.ru[key]))
    }
  })

  it('name every type and every column, and every literal key of the screen', () => {
    const sources = import.meta.glob<string>(
      ['./*.{ts,tsx}', '../tabs/BranchTransferTab.tsx', '!./*.test.tsx'],
      { query: '?raw', import: 'default', eager: true },
    )
    const used = Object.values(sources).flatMap((s) =>
      [...s.matchAll(/'(bt[A-Z]\w*)'/g)].map((m) => m[1]),
    )
    expect(used.length).toBeGreaterThan(60)
    const wanted = [
      ...ENTITIES.map((e) => `btMany_${e}`),
      ...FIELDS.map((f) => `btField_${f}`),
      ...used,
    ]
    expect(wanted.filter((k) => !dict.uk[k] || !dict.ru[k])).toEqual([])
  })

  it('are Russian in the Russian interface', async () => {
    localStorage.setItem('hlviewer-language', 'ru')
    open()
    fireEvent.change(screen.getByLabelText(ru.btFile), {
      target: { files: [new File(['{}'], 'a.json')] },
    })
    await screen.findByText('a.json')
    press(ru.btPreview)
    expect(await screen.findByText(ru.btSection_changed)).toBeInTheDocument()
    expect(screen.getAllByText(ru.btMany_gas_volume_line).length).toBeGreaterThan(0)
    expect(screen.getByText(`${ru.btField_name}:`)).toBeInTheDocument()
  })
})
