import { useMemo, useState } from 'react'
import { Alert, Badge, Button, Group, List, Loader, Modal, Stack, Table, Text } from '@mantine/core'
import {
  IconAlertTriangle,
  IconArrowBackUp,
  IconCheck,
  IconEye,
  IconHistory,
  IconInfoCircle,
} from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { deviceCatalogApi, type BranchImportReport } from '@/api/admin'
import { fill } from '@/lib/text'
import { useLanguage } from '@/locales/LanguageContext'
import { BlockingConflicts, ConflictNotes, LumgMapping, MadeDecisions } from './Conflicts'
import { ReportLists } from './ReportLists'
import { inOrder } from './reportRows'
import {
  blockingConflicts,
  isApplicable,
  maybeRepeated,
  totals,
  type TransferRequest,
} from './transferRequest'
import { entityName, stamp, type ModelNames, type Translate } from './transferText'
import type { TransferRun } from './useTransferRun'
import { dpdRequestLines, otherWarnings, renamesIn } from './warnings'

type BranchName = (id: number) => string | undefined

const modeName = (t: Translate, request: TransferRequest) =>
  t(request.kind === 'snapshot' ? 'btMode_undo' : `btMode_${request.mode}`)

/** Everything from the preview on: the report, its questions, the confirmation, the result. */
export function TransferReview({
  run,
  branchName,
  onUndo,
  onShowSaved,
}: {
  run: TransferRun
  branchName: BranchName
  onUndo: (branchId: number, snapshotId: number) => void
  /** Absent where the saved states are on the screen already. */
  onShowSaved?: (branchId: number) => void
}) {
  const { t } = useLanguage()
  const [asking, setAsking] = useState(false)
  const { request, report, fresh, phase, problem, finished, unclear } = run
  const models = useModelNames()

  const conflicts = useMemo(() => (report ? blockingConflicts(report) : []), [report])
  const openKeys = useMemo(() => new Set(conflicts.map((c) => c.key)), [conflicts])
  const decidedLumgs = useMemo(
    () =>
      new Set(
        Object.values(request?.decisions ?? {})
          .filter((d) => d.entity === 'lumg')
          .map((d) => d.label),
      ),
    [request],
  )
  const existingBranch = report && report.matched_by !== 'new' ? report.branch_id : null
  const showSaved = (branchId: number | null) =>
    onShowSaved &&
    branchId !== null && (
      <Button
        mt="sm"
        size="compact-sm"
        variant="default"
        leftSection={<IconHistory size={14} />}
        onClick={() => onShowSaved(branchId)}
      >
        {t('btShowSaved')}
      </Button>
    )
  const applyLabel = t(request?.kind === 'snapshot' ? 'btReturn' : 'btApply')

  return (
    <Stack gap="sm">
      {unclear && (
        <Alert
          color="orange"
          icon={<IconAlertTriangle size={16} />}
          title={t('btUnclearTitle')}
          role="alert"
        >
          <Text size="sm">
            {t(unclear.kind === 'result_unknown' ? 'btUnclearSaving' : 'btUnclearText')}
          </Text>
          <Text size="sm" mt={4}>
            {t('btNotRepeated')}
          </Text>
          {showSaved(unclear.branchId)}
        </Alert>
      )}

      {problem && (
        <Alert
          color="red"
          variant="light"
          icon={<IconAlertTriangle size={16} />}
          title={t(
            problem.during === 'preview'
              ? 'btNoPreview'
              : maybeRepeated(problem)
                ? 'btNotAppliedNow'
                : 'btNotApplied',
          )}
          role="alert"
        >
          <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
            {problem.kind === 'refused' ? problem.message : t(`btProblem_${problem.kind}`)}
          </Text>
          {problem.during === 'preview' && problem.kind !== 'refused' && (
            <Text size="xs" mt={4}>
              {t('btPreviewHarmless')}
            </Text>
          )}
          {problem.kind === 'preview_outdated' && showSaved(existingBranch)}
        </Alert>
      )}

      {run.turnedDown && (
        <Alert
          color="red"
          variant="light"
          icon={<IconAlertTriangle size={16} />}
          title={t('btNotApplied')}
          role="alert"
        >
          <Text size="sm">{t('btTurnedDown')}</Text>
        </Alert>
      )}

      {phase && (
        <Group gap="xs" role="status">
          <Loader size="xs" />
          <Text size="sm">{t(phase === 'apply' ? 'btApplying' : 'btPreviewing')}</Text>
        </Group>
      )}

      {finished && !phase && (
        <Result
          report={finished.report}
          undone={finished.request.kind === 'snapshot'}
          models={models}
          busy={run.busy}
          onUndo={onUndo}
        />
      )}

      {request && report && (
        <>
          {!fresh && !phase && (
            <Alert color="blue" variant="light" icon={<IconInfoCircle size={16} />} role="status">
              <Text size="sm" mb={8}>
                {t(run.sameAnswers ? 'btOutdated' : 'btStale')}
              </Text>
              <PreviewButton
                run={run}
                label={t(run.sameAnswers ? 'btPreviewOnceMore' : 'btPreviewWithAnswers')}
              />
            </Alert>
          )}
          <ReportHead report={report} branchName={branchName} mode={modeName(t, request)} />
          <Messages color="red" title={t('btErrors')} items={report.errors} />
          {/* Beside the report they belong to, also while it waits for a new preview. */}
          <BlockingConflicts
            conflicts={conflicts}
            decisions={request.decisions}
            disabled={run.busy}
            onChange={(decisions) => run.change({ ...request, decisions })}
          />
          {request.kind === 'file' && (
            <LumgMapping
              report={report}
              value={request.lumgMap}
              decided={decidedLumgs}
              disabled={run.busy}
              onChange={(lumgMap) => run.change({ ...request, lumgMap })}
            />
          )}
          <MadeDecisions
            decisions={request.decisions}
            open={openKeys}
            disabled={run.busy}
            onChange={(decisions) => run.change({ ...request, decisions })}
          />
          {fresh && (
            <>
              <ConflictNotes conflicts={report.conflicts.filter((c) => !c.blocking)} />
              <Warnings report={report} />
              {isApplicable(report) ? (
                <>
                  <Totals report={report} />
                  <DpdRequests report={report} />
                  <Group gap="sm">
                    <Button
                      size="compact-sm"
                      color="teal"
                      leftSection={<IconCheck size={14} />}
                      disabled={!run.canApply}
                      onClick={() => setAsking(true)}
                    >
                      {applyLabel}
                    </Button>
                    <Text size="xs" c="dimmed">
                      {t('btNothingWritten')}
                    </Text>
                  </Group>
                  <ReportLists report={report} models={models} />
                </>
              ) : (
                <Group gap="sm">
                  <Button size="compact-sm" color="teal" disabled>
                    {applyLabel}
                  </Button>
                  <Text size="sm">{t('btListsLater')}</Text>
                </Group>
              )}
            </>
          )}
        </>
      )}

      <Modal
        opened={asking && run.canApply}
        onClose={() => setAsking(false)}
        title={t(request?.kind === 'snapshot' ? 'btConfirmUndo' : 'btConfirmImport')}
        transitionProps={{ duration: 0 }}
      >
        {request && report && (
          <Confirmation
            request={request}
            report={report}
            branchName={branchName}
            onCancel={() => setAsking(false)}
            onConfirm={() => {
              setAsking(false)
              void run.apply()
            }}
          />
        )}
      </Modal>
    </Stack>
  )
}

export function PreviewButton({
  run,
  label,
  disabled,
}: {
  run: TransferRun
  label: string
  disabled?: boolean
}) {
  return (
    <Button
      size="compact-sm"
      leftSection={<IconEye size={14} />}
      loading={run.phase === 'preview'}
      disabled={disabled || run.busy}
      onClick={() => void run.preview()}
    >
      {label}
    </Button>
  )
}

/** The local name, and the one it gets when the file calls it differently. */
function branchTitle(report: BranchImportReport, branchName: BranchName) {
  const here = report.branch_id === null ? undefined : branchName(report.branch_id)
  return here && here !== report.branch_name
    ? `«${here}» → «${report.branch_name}»`
    : `«${report.branch_name}»`
}

function ReportHead({
  report,
  branchName,
  mode,
}: {
  report: BranchImportReport
  branchName: BranchName
  mode: string
}) {
  const { t } = useLanguage()
  if (!report.branch_name) return null
  return (
    <Group gap="xs">
      <Text size="sm" fw={600}>
        {t('btBranch')} {branchTitle(report, branchName)}
      </Text>
      <Badge size="sm" variant="light" color={report.matched_by === 'new' ? 'blue' : 'gray'}>
        {t(`btTarget_${report.matched_by}`)}
      </Badge>
      <Badge size="sm" variant="outline">
        {mode}
      </Badge>
    </Group>
  )
}

const FIRST = 10

function Messages({
  color,
  title,
  items,
  whole = false,
}: {
  color: string
  title: string
  items: string[]
  /** All at once: something in it must not be missed. */
  whole?: boolean
}) {
  const { t } = useLanguage()
  const [all, setAll] = useState(whole)
  if (!items.length) return null
  return (
    <Alert
      color={color}
      variant="light"
      icon={<IconAlertTriangle size={16} />}
      title={`${title}: ${items.length}`}
    >
      <List size="xs" spacing={4} mah={320} style={{ overflowY: 'auto', overflowWrap: 'anywhere' }}>
        {(all ? items : items.slice(0, FIRST)).map((item, i) => (
          <List.Item key={i}>{item}</List.Item>
        ))}
      </List>
      {items.length > FIRST && !all && (
        <Button size="compact-xs" variant="subtle" mt={4} onClick={() => setAll(true)}>
          {fill(t('btShowAll'), { n: items.length })}
        </Button>
      )}
    </Alert>
  )
}

function Warnings({ report }: { report: BranchImportReport }) {
  const { t } = useLanguage()
  const items = otherWarnings(report).map((text) => renamesIn(text) ?? text)
  return (
    <>
      {items.map(
        (item, i) =>
          typeof item !== 'string' && (
            <Alert
              key={i}
              color="yellow"
              variant="light"
              icon={<IconAlertTriangle size={16} />}
              title={`${t('btRenames')}: ${item.total}`}
            >
              <Text size="sm">{item.before}</Text>
              <List
                size="sm"
                my={6}
                mah={320}
                style={{ overflowY: 'auto', overflowWrap: 'anywhere' }}
              >
                {item.pairs.map(([old, now], n) => (
                  <List.Item key={n}>
                    {old} → <b>{now}</b>
                  </List.Item>
                ))}
              </List>
              <Text size="sm">{item.after}</Text>
            </Alert>
          ),
      )}
      <Messages
        color="yellow"
        title={t('btWarnings')}
        items={items.filter((item) => typeof item === 'string')}
        whole
      />
    </>
  )
}

/** Right above the button and again in the confirmation: it costs hours of ДПД. */
function DpdRequests({ report }: { report: BranchImportReport }) {
  const { t } = useLanguage()
  const lines = dpdRequestLines(t, report.dpd_requests)
  if (!lines.length) return null
  return (
    <Alert
      color="yellow"
      variant="light"
      icon={<IconAlertTriangle size={16} />}
      title={t('btDpdRequests')}
    >
      <Text size="sm">{t('btDpdIntro')}</Text>
      <List size="sm" mt={4}>
        {lines.map((line) => (
          <List.Item key={line}>{line}</List.Item>
        ))}
      </List>
    </Alert>
  )
}

const COLUMNS = ['btColFound', 'btColUpdated', 'btColCreated', 'btColRemoved', 'btColLocal']

function Totals({ report }: { report: BranchImportReport }) {
  const { t } = useLanguage()
  const { created, updated, removed } = totals(report)
  const entities = inOrder(
    [report.matched, report.created, report.updated, report.removed, report.local_only].flatMap(
      (counts) => Object.keys(counts),
    ),
  )
  const found = (entity: string) => {
    const how = report.matched[entity]
    return how ? Object.values(how).reduce((a, b) => a + b, 0) : undefined
  }
  const cell = (n: number | undefined, color?: string) => (
    <Table.Td ta="right" c={n ? color : 'dimmed'} fw={n && color ? 600 : undefined}>
      {n ?? '—'}
    </Table.Td>
  )
  return (
    <Stack gap={6}>
      {created + updated + removed === 0 && (
        <Text size="sm">{t(report.applied ? 'btNoChangesDone' : 'btNoChanges')}</Text>
      )}
      {entities.length > 0 && (
        <Table
          withTableBorder
          highlightOnHover
          fz="xs"
          verticalSpacing={4}
          aria-label={t('btTotals')}
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('btWhat')}</Table.Th>
              {COLUMNS.map((key) => (
                <Table.Th key={key} w={120} ta="right">
                  {t(key)}
                </Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {entities.map((e) => (
              <Table.Tr key={e}>
                <Table.Td>{entityName(t, e)}</Table.Td>
                {cell(found(e))}
                {cell(report.updated[e] ?? 0, 'blue')}
                {cell(report.created[e] ?? 0, 'teal')}
                {cell(report.removed[e] ?? 0, 'red')}
                {cell(report.local_only[e]?.length ?? 0)}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  )
}

function Numbers({ report }: { report: BranchImportReport }) {
  const { t } = useLanguage()
  const n = totals(report)
  return (
    <List size="sm" spacing={2}>
      <List.Item>{fill(t('btNumUpdated'), { n: n.updated })}</List.Item>
      <List.Item>{fill(t('btNumCreated'), { n: n.created })}</List.Item>
      <List.Item>
        <Text span inherit c={n.removed ? 'red' : undefined} fw={n.removed ? 600 : undefined}>
          {fill(t('btNumRemoved'), { n: n.removed })}
        </Text>
      </List.Item>
    </List>
  )
}

function Confirmation({
  request,
  report,
  branchName,
  onCancel,
  onConfirm,
}: {
  request: TransferRequest
  report: BranchImportReport
  branchName: BranchName
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useLanguage()
  // Not by the id: the preview of a new branch has one too, already rolled back.
  const isNew = report.matched_by === 'new'
  const hidden = report.conflicts.filter((c) => c.reason === 'archive_hidden').length
  const warned = otherWarnings(report).length
  return (
    <Stack gap="sm">
      <div>
        <Text size="sm">
          {t('btBranch')}: <b>{branchTitle(report, branchName)}</b>
          {isNew && ` — ${t('btTarget_new')}`}
        </Text>
        <Text size="sm">
          {t('btMode')}: <b>{modeName(t, request)}</b>
        </Text>
        <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
          {request.kind === 'file'
            ? fill(t('btFileNamed'), { name: request.file.name })
            : request.info && fill(t('btStateOf'), { date: stamp(request.info.created_at) })}
        </Text>
      </div>
      <Numbers report={report} />
      {hidden > 0 && (
        <Text size="sm" fw={600}>
          {fill(t('btNumHidden'), { n: hidden })}
        </Text>
      )}
      {warned > 0 && (
        <Text size="sm" fw={600}>
          {fill(t('btNumWarnings'), { n: warned })}
        </Text>
      )}
      <DpdRequests report={report} />
      <Text size="xs" c="dimmed">
        {t(isNew ? 'btNoUndoForNew' : 'btUndoPossible')}
      </Text>
      <Group justify="flex-end" gap="sm">
        <Button variant="default" size="sm" onClick={onCancel}>
          {t('btCancel')}
        </Button>
        <Button size="sm" color="teal" onClick={onConfirm} data-autofocus>
          {t(request.kind === 'snapshot' ? 'btReturn' : 'btApply')}
        </Button>
      </Group>
    </Stack>
  )
}

function Result({
  report,
  undone,
  models,
  busy,
  onUndo,
}: {
  report: BranchImportReport
  undone: boolean
  models: ModelNames
  busy: boolean
  onUndo: (branchId: number, snapshotId: number) => void
}) {
  const { t } = useLanguage()
  const { branch_id: branchId, snapshot_id: snapshotId } = report
  return (
    <>
      <Alert
        color="teal"
        variant="light"
        icon={<IconCheck size={16} />}
        title={t(undone ? 'btUndoDone' : 'btImportDone')}
        role="status"
      >
        <Text size="sm" mb={4}>
          {t('btBranch')} «{report.branch_name}»
        </Text>
        <Numbers report={report} />
        {branchId !== null && snapshotId !== null && (
          <Button
            mt="sm"
            size="compact-sm"
            variant="default"
            leftSection={<IconArrowBackUp size={14} />}
            disabled={busy}
            onClick={() => onUndo(branchId, snapshotId)}
          >
            {t(undone ? 'btUndoUndo' : 'btUndo')}
          </Button>
        )}
      </Alert>
      <ConflictNotes conflicts={report.conflicts.filter((c) => !c.blocking)} />
      <Warnings report={report} />
      <DpdRequests report={report} />
      <Totals report={report} />
      <ReportLists report={report} models={models} />
    </>
  )
}

/** The report names a corrector's model by its id only. */
function useModelNames(): ModelNames {
  const { data } = useQuery({
    queryKey: ['admin', 'corrector-types'],
    queryFn: deviceCatalogApi.correctorTypes,
  })
  return useMemo(() => (data ? new Map(data.map((m) => [m.id, m.model_name])) : null), [data])
}
