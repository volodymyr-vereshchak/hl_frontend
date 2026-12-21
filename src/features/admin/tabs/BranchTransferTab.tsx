import { useRef, useState } from 'react'
import {
  Alert,
  Button,
  Divider,
  Group,
  Loader,
  Radio,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
} from '@mantine/core'
import {
  IconAlertTriangle,
  IconArrowBackUp,
  IconHistory,
  IconPackageExport,
  IconUpload,
} from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import {
  branchAdminApi,
  branchTransferApi,
  type BranchSnapshot,
  type TransferMode,
} from '@/api/admin'
import { fill } from '@/lib/text'
import { useLanguage } from '@/locales/LanguageContext'
import type { Branch } from '@/types'
import { AdminTabHeader } from '../AdminTableShell'
import { PreviewButton, TransferReview } from '../transfer/TransferReview'
import type { PickedFile, TransferTarget } from '../transfer/transferRequest'
import { stamp, withStamps } from '../transfer/transferText'
import { useTransferGate, useTransferRun, type TransferRun } from '../transfer/useTransferRun'
import { toOptions } from '../useAdminTopology'

type View = 'export' | 'import' | 'saved'

/** A branch's configuration: in from a file, back to a saved state, out to a file. */
export function BranchTransferTab() {
  const { t } = useLanguage()
  const { data: branches = [] } = useQuery({
    queryKey: ['admin', 'branches'],
    queryFn: branchAdminApi.getAll,
  })
  const [view, setView] = useState<View>('import')
  const gate = useTransferGate()
  const fromFile = useTransferRun(gate)
  const fromSaved = useTransferRun(gate)
  const [savedOf, setSavedOf] = useState<number | null>(null)

  const branchName = (id: number) => branches.find((b) => b.id === id)?.name
  const showSavedOf = (id: number | null) => {
    setSavedOf(id)
    fromSaved.change(null)
  }
  const goBack = (branchId: number, snapshotId: number, info?: BranchSnapshot) => {
    setSavedOf(branchId)
    setView('saved')
    void fromSaved.preview({ kind: 'snapshot', branchId, snapshotId, info, decisions: {} })
  }

  return (
    <Stack gap="md">
      <AdminTabHeader title={t('btTitle')} description={t('btSubtitle')} />
      <Tabs value={view} onChange={(v) => v && setView(v as View)}>
        <Tabs.List mb="md">
          <Tabs.Tab value="import" leftSection={<IconUpload size={14} />}>
            {t('btTabImport')}
          </Tabs.Tab>
          <Tabs.Tab value="saved" leftSection={<IconHistory size={14} />}>
            {t('btTabSaved')}
          </Tabs.Tab>
          <Tabs.Tab value="export" leftSection={<IconPackageExport size={14} />}>
            {t('btTabExport')}
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="import">
          <ImportForm run={fromFile} branches={branches} />
          <Divider my="md" />
          <TransferReview
            run={fromFile}
            branchName={branchName}
            onUndo={goBack}
            onShowSaved={(id) => {
              if (id !== savedOf) showSavedOf(id)
              setView('saved')
            }}
          />
        </Tabs.Panel>
        <Tabs.Panel value="saved">
          <SavedStates
            run={fromSaved}
            branches={branches}
            branchId={savedOf}
            onBranch={showSavedOf}
            onReturn={(s) => goBack(s.branch_id, s.id, s)}
          />
          <Divider my="md" />
          <TransferReview run={fromSaved} branchName={branchName} onUndo={goBack} />
        </Tabs.Panel>
        <Tabs.Panel value="export">
          <ExportForm branches={branches} />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  )
}

function ImportForm({ run, branches }: { run: TransferRun; branches: Branch[] }) {
  const { t } = useLanguage()
  const input = useRef<HTMLInputElement>(null)
  const picks = useRef(0)
  const [file, setFile] = useState<PickedFile | null>(null)
  const [target, setTarget] = useState<TransferTarget>('auto')
  const [mode, setMode] = useState<TransferMode>('update')
  const [unreadable, setUnreadable] = useState(false)

  const ask = (
    next: { file?: PickedFile | null; target?: TransferTarget; mode?: TransferMode },
    /** Another file or branch raises other questions; another mode, the same ones. */
    keepAnswers = false,
  ) => {
    const picked = next.file === undefined ? file : next.file
    const old = keepAnswers && run.request?.kind === 'file' ? run.request : null
    run.change(
      picked && {
        kind: 'file',
        file: picked,
        target: next.target ?? target,
        mode: next.mode ?? mode,
        lumgMap: old?.lumgMap ?? {},
        decisions: old?.decisions ?? {},
      },
    )
  }

  const pick = async (picked: File | undefined) => {
    if (!picked) return
    const number = ++picks.current
    let content: Blob | null = null
    try {
      content = new Blob([await picked.arrayBuffer()], { type: 'application/json' })
    } catch {
      /* moved or locked since it was picked */
    }
    if (number !== picks.current) return
    // Let the same file be picked again after it was corrected.
    if (input.current) input.current.value = ''
    const next = content && { pick: number, name: picked.name, content }
    setUnreadable(!next)
    setFile(next)
    ask({ file: next })
  }

  return (
    <Stack gap="sm">
      <Group gap="sm" align="center">
        <Button
          size="compact-sm"
          variant="default"
          leftSection={<IconUpload size={14} />}
          disabled={run.busy}
          onClick={() => input.current?.click()}
        >
          {t('btPickFile')}
        </Button>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          aria-label={t('btFile')}
          disabled={run.busy}
          style={{ display: 'none' }}
          onChange={(e) => void pick(e.currentTarget.files?.[0])}
        />
        <Text size="xs" c={file ? undefined : 'dimmed'} style={{ overflowWrap: 'anywhere' }}>
          {file?.name ?? t('btNoFile')}
        </Text>
      </Group>
      {unreadable && (
        <Text size="sm" c="red" role="alert">
          {t('btUnreadable')}
        </Text>
      )}
      <Select
        size="xs"
        w={380}
        label={t('btTarget')}
        description={t('btTargetHint')}
        data={[
          { value: 'auto', label: t('btTargetAuto') },
          ...toOptions(branches),
          { value: 'new', label: t('btCreateBranch') },
        ]}
        value={String(target)}
        onChange={(v) => {
          const next = v === null || v === 'auto' ? 'auto' : v === 'new' ? 'new' : Number(v)
          setTarget(next)
          ask({ target: next })
        }}
        disabled={run.busy}
        searchable
        allowDeselect={false}
      />
      <Radio.Group
        size="xs"
        label={t('btMode')}
        value={mode}
        onChange={(v) => {
          setMode(v as TransferMode)
          ask({ mode: v as TransferMode }, true)
        }}
      >
        <Stack gap={6} mt={6}>
          {(['update', 'restore'] as const).map((m) => (
            <Radio
              key={m}
              size="xs"
              value={m}
              disabled={run.busy}
              label={t(`btMode_${m}`)}
              description={t(`btModeHint_${m}`)}
            />
          ))}
        </Stack>
      </Radio.Group>
      <Group gap="sm">
        <PreviewButton run={run} label={t('btPreview')} disabled={!file} />
        <Text size="xs" c="dimmed">
          {t('btPreviewHint')}
        </Text>
      </Group>
    </Stack>
  )
}

function SavedStates({
  run,
  branches,
  branchId,
  onBranch,
  onReturn,
}: {
  run: TransferRun
  branches: Branch[]
  branchId: number | null
  onBranch: (id: number | null) => void
  onReturn: (snapshot: BranchSnapshot) => void
}) {
  const { t } = useLanguage()
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['admin', 'branch-snapshots', branchId],
    queryFn: () => branchTransferApi.snapshots(branchId!),
    enabled: branchId !== null,
  })
  const chosen = run.request?.kind === 'snapshot' ? run.request.snapshotId : null

  return (
    <Stack gap="sm">
      <Text size="xs" c="dimmed">
        {t('btSavedHint')}
      </Text>
      <Select
        size="xs"
        w={380}
        label={t('btBranch')}
        placeholder={t('btPickBranch')}
        data={toOptions(branches)}
        value={branchId === null ? null : String(branchId)}
        onChange={(v) => onBranch(v === null ? null : Number(v))}
        disabled={run.busy}
        searchable
      />
      {branchId !== null && error && (
        <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />} role="alert">
          <Text size="sm" mb={6}>
            {t('btSavedFailed')}
          </Text>
          <Button size="compact-xs" variant="default" onClick={() => void refetch()}>
            {t('btRetry')}
          </Button>
        </Alert>
      )}
      {branchId !== null && !data && isFetching && <Loader size="sm" />}
      {data && !error && data.length === 0 && (
        <Text size="sm" c="dimmed">
          {t('btSavedNone')}
        </Text>
      )}
      {data && data.length > 0 && (
        <Table withTableBorder highlightOnHover fz="xs" aria-label={t('btTabSaved')}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th w={130}>{t('btSavedWhen')}</Table.Th>
              <Table.Th w={160}>{t('btSavedWho')}</Table.Th>
              <Table.Th>{t('btSavedWhy')}</Table.Th>
              <Table.Th w={130} />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.map((s) => (
              <Table.Tr
                key={s.id}
                bg={s.id === chosen ? 'var(--mantine-color-default-hover)' : undefined}
              >
                <Table.Td>{stamp(s.created_at)}</Table.Td>
                <Table.Td style={{ overflowWrap: 'anywhere' }}>{s.created_by || '—'}</Table.Td>
                <Table.Td style={{ overflowWrap: 'anywhere' }}>{withStamps(s.reason)}</Table.Td>
                <Table.Td>
                  <Button
                    size="compact-xs"
                    variant="default"
                    leftSection={<IconArrowBackUp size={12} />}
                    disabled={run.busy}
                    aria-label={fill(t('btReturnTo'), { date: stamp(s.created_at) })}
                    onClick={() => onReturn(s)}
                  >
                    {t('btReturn')}
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  )
}

function ExportForm({ branches }: { branches: Branch[] }) {
  const { t } = useLanguage()
  const [branch, setBranch] = useState<string | null>(null)
  return (
    <Stack gap="sm">
      <Group gap="sm" align="flex-end" wrap="wrap">
        <Select
          size="xs"
          w={380}
          label={t('btBranch')}
          placeholder={t('btPickBranch')}
          data={toOptions(branches)}
          value={branch}
          onChange={setBranch}
          searchable
        />
        <Button
          size="compact-sm"
          leftSection={<IconPackageExport size={14} />}
          disabled={!branch}
          onClick={() => branch && branchTransferApi.download(Number(branch))}
        >
          {t('btExport')}
        </Button>
      </Group>
      <Alert
        color="red"
        variant="light"
        icon={<IconAlertTriangle size={16} />}
        title={t('btExportSecrets')}
      >
        <Text size="sm">{t('btExportCare')}</Text>
      </Alert>
      <Text size="xs" c="dimmed">
        {t('btExportHolds')}
      </Text>
    </Stack>
  )
}
