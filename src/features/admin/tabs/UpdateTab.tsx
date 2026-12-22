import { Fragment, useState, type ReactNode } from 'react'
import {
  Stack,
  Group,
  Text,
  Button,
  Table,
  Badge,
  Box,
  Paper,
  Select,
  TextInput,
  Alert,
  Loader,
} from '@mantine/core'
import {
  IconAlertTriangle,
  IconCheck,
  IconFolders,
  IconInfoCircle,
  IconPlayerPlay,
  IconRefresh,
  IconRotate,
} from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { notifications } from '@mantine/notifications'
import { updateApi, lumgAdminApi, type UpdateJobStatus } from '@/api/admin'
import { ApiError } from '@/lib/apiClient'
import { fill } from '@/lib/text'
import { useLanguage } from '@/locales/LanguageContext'
import { AdminTabHeader } from '../AdminTableShell'
import { useAdminNavigation } from '../adminNavigation'

const STATUS_COLOR: Record<string, string> = {
  done: 'teal',
  running: 'blue',
  queued: 'grape',
  pending: 'gray',
  partial: 'orange',
  error: 'red',
}
const STATUSES = ['idle', 'running', 'done', 'partial', 'error', 'queued', 'pending']
const STATUS_QUERY = ['admin', 'update-status']

/** What was asked for: everything, the direct update, the reset, or one ЛУМГ. */
type Asked = 'all' | 'direct' | 'reset' | number

interface Refusal {
  asked: Asked
  title: string
  text: string
  /** No active path, so the way out is on another tab. */
  paths: boolean
}

function tally({ lumgs }: UpdateJobStatus) {
  const all = Object.values(lumgs ?? {})
  const good = all.filter((s) => s === 'done').length
  const bad = all.filter((s) => s === 'error').length
  return { good, bad, total: all.length, left: all.length - good - bad }
}

/**
 * Hostlib update job control. Job state is DB-backed on the server (shared by
 * all uvicorn workers), so a 429 means another user already started a run.
 */
export function UpdateTab() {
  const { t, getLocale } = useLanguage()
  const qc = useQueryClient()
  const openTab = useAdminNavigation((s) => s.openTab)
  const [directLumg, setDirectLumg] = useState<string | null>(null)
  const [directPath, setDirectPath] = useState('')
  /** On the page and not in a toast: it says what to do next. */
  const [refusal, setRefusal] = useState<Refusal | null>(null)

  const { data: lumgs } = useQuery({ queryKey: ['admin', 'lumgs'], queryFn: lumgAdminApi.getAll })
  const {
    data: status,
    isLoading,
    isError,
  } = useQuery({
    queryKey: STATUS_QUERY,
    queryFn: updateApi.status,
    // Poll while a job is running (matches the old 2s cadence), and while the
    // state is unknown: a run may have started without us hearing of it.
    refetchInterval: (q) =>
      q.state.data?.status === 'running' ? 2000 : q.state.status === 'error' ? 10_000 : false,
  })

  const running = status?.status === 'running'

  const run = useMutation<UpdateJobStatus, Error, Asked>({
    mutationFn: (asked) => {
      if (asked === 'all') return updateApi.updateAll()
      if (asked === 'reset') return updateApi.reset()
      if (asked === 'direct') return updateApi.updateDirect(Number(directLumg), directPath)
      return updateApi.updateLumg(asked)
    },
    onMutate: () => setRefusal(null),
    onSuccess: (state, asked) => {
      // The answer is the state of the run just begun. Shown at once, it also
      // starts the polling, so a run over before the next look is not missed.
      if (state?.status) qc.setQueryData(STATUS_QUERY, state)
      if (asked === 'reset') notifications.show({ message: t('updStateReset'), color: 'teal' })
    },
    onError: (e, asked) => {
      const code = e instanceof ApiError ? e.status : null
      // No answer, or a proxy's: the run may have begun all the same.
      const unknown = code === null || code >= 500
      setRefusal({
        asked,
        title: asked === 'reset' ? 'updResetFailed' : unknown ? 'updUnknown' : 'updRefused',
        text: unknown ? t('updNoAnswer') : code === 429 ? t('updBusy') : e.message,
        paths: code === 409,
      })
    },
    // After a refusal too: the run that stands in the way is worth seeing.
    onSettled: () => qc.invalidateQueries({ queryKey: STATUS_QUERY }),
  })
  const asking = (asked: Asked) => run.isPending && run.variables === asked

  const refusalOf = (asked: Asked) =>
    refusal?.asked === asked ? (
      <Alert
        color="red"
        variant="light"
        icon={<IconAlertTriangle size={16} />}
        title={t(refusal.title)}
        role="alert"
        withCloseButton
        closeButtonLabel={t('updClose')}
        onClose={() => setRefusal(null)}
      >
        <Text size="sm" style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>
          {refusal.text}
        </Text>
        {refusal.paths && (
          <Button
            mt="xs"
            size="compact-sm"
            variant="default"
            leftSection={<IconFolders size={14} />}
            onClick={() => openTab('paths')}
          >
            {t('updOpenPaths')}
          </Button>
        )}
      </Alert>
    ) : null

  const statusWord = (s: string) => (STATUSES.includes(s) ? t(`updSt_${s}`) : s)
  const time = (iso: string | null | undefined) =>
    iso ? new Date(iso).toLocaleString(getLocale()) : '—'

  return (
    <Stack gap="md">
      <AdminTabHeader
        title={t('updTitle')}
        description={t('updSubtitle')}
        actions={
          <>
            {status && (
              <Badge
                size="lg"
                variant="light"
                tt="none"
                color={STATUS_COLOR[status.status] ?? 'gray'}
                leftSection={running ? <Loader size={10} color="blue" /> : undefined}
              >
                {statusWord(status.status)}
              </Badge>
            )}
            <Button
              size="xs"
              leftSection={<IconRefresh size={16} />}
              onClick={() => run.mutate('all')}
              loading={asking('all')}
              disabled={running || run.isPending}
            >
              {t('updAll')}
            </Button>
            <Button
              size="xs"
              variant="default"
              leftSection={<IconRotate size={16} />}
              onClick={() => run.mutate('reset')}
              loading={asking('reset')}
              disabled={run.isPending}
            >
              {t('updReset')}
            </Button>
          </>
        }
      />

      {refusalOf('all')}
      {refusalOf('reset')}

      {isError && (
        <Alert color="orange" variant="light" icon={<IconAlertTriangle size={16} />} role="alert">
          {t('updStatusFailed')}
        </Alert>
      )}

      {status && (
        <RunSummary
          status={status}
          time={time}
          only={lumgs?.find((l) => l.id === status.lumg_id)?.name}
        />
      )}

      <Paper withBorder radius="md">
        {isLoading ? (
          <Box p="md">
            <Loader size="sm" color="petrol" />
          </Box>
        ) : (
          <Table striped highlightOnHover verticalSpacing={6}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={70}>ID</Table.Th>
                <Table.Th>{t('updLumg')}</Table.Th>
                <Table.Th w="50%">{t('updStatus')}</Table.Th>
                <Table.Th w={130} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {(lumgs ?? []).map((l) => {
                const st = status?.lumgs?.[String(l.id)]
                const why =
                  status?.lumg_errors?.[String(l.id)] ?? (st === 'error' ? t('updNoReason') : null)
                const refused = refusalOf(l.id)
                return (
                  <Fragment key={l.id}>
                    <Table.Tr>
                      <Table.Td>{l.id}</Table.Td>
                      <Table.Td>{l.name}</Table.Td>
                      <Table.Td>
                        {st ? (
                          <Badge
                            size="sm"
                            variant="light"
                            tt="none"
                            color={STATUS_COLOR[st] ?? 'gray'}
                          >
                            {st === 'done' ? t('updLumgDone') : statusWord(st)}
                          </Badge>
                        ) : (
                          <Text c="dimmed" size="sm">
                            —
                          </Text>
                        )}
                        {why && (
                          <Text
                            size="xs"
                            mt={4}
                            style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}
                          >
                            {why}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Button
                          size="compact-xs"
                          variant="light"
                          leftSection={<IconPlayerPlay size={13} />}
                          aria-label={fill(t('updOneNamed'), { name: l.name })}
                          onClick={() => run.mutate(l.id)}
                          loading={asking(l.id)}
                          disabled={running || run.isPending}
                        >
                          {t('updOne')}
                        </Button>
                      </Table.Td>
                    </Table.Tr>
                    {refused && (
                      <Table.Tr>
                        <Table.Td colSpan={4}>{refused}</Table.Td>
                      </Table.Tr>
                    )}
                  </Fragment>
                )
              })}
            </Table.Tbody>
          </Table>
        )}
      </Paper>

      <Paper withBorder radius="md" p="md">
        <Text fw={600} size="sm" mb={4}>
          {t('updDirect')}
        </Text>
        <Text size="xs" c="dimmed" mb="sm">
          {t('updDirectHint')}
        </Text>
        <Group align="flex-end" gap="sm" mb={refusal?.asked === 'direct' ? 'sm' : 0}>
          <Select
            label={t('updLumg')}
            data={(lumgs ?? []).map((l) => ({ value: String(l.id), label: l.name }))}
            value={directLumg}
            onChange={setDirectLumg}
            searchable
            w={260}
            size="xs"
          />
          <TextInput
            label={t('updPath')}
            value={directPath}
            onChange={(e) => setDirectPath(e.currentTarget.value)}
            placeholder="/app/hostlibs/..."
            style={{ flex: 1 }}
            size="xs"
          />
          <Button
            size="xs"
            onClick={() => run.mutate('direct')}
            loading={asking('direct')}
            disabled={!directLumg || !directPath || running || run.isPending}
          >
            {t('updRun')}
          </Button>
        </Group>
        {refusalOf('direct')}
      </Paper>
    </Stack>
  )
}

/** How the current run is going, or how the last one ended. */
function RunSummary({
  status,
  time,
  only,
}: {
  status: UpdateJobStatus
  time: (iso: string | null | undefined) => string
  /** The ЛУМГ the run was for, when it was for one. */
  only: string | undefined
}) {
  const { t } = useLanguage()
  const { good, bad, left, total } = tally(status)
  const scope = only && <Text size="sm">{fill(t('updOnly'), { name: only })}</Text>

  if (status.status === 'running')
    return (
      <Alert color="blue" variant="light" icon={<Loader size={14} color="blue" />} role="status">
        <Text size="sm">{fill(t('updRunning'), { time: time(status.started_at) })}</Text>
        {scope}
        {total > 0 && <Text size="sm">{fill(t('updProcessed'), { done: good + bad, total })}</Text>}
      </Alert>
    )
  if (!status.started_at && !status.finished_at && !status.error) return null

  // "done" with failures among the ЛУМГ is what a server without `partial` says.
  const end = status.status === 'done' && bad > 0 ? (good ? 'partial' : 'error') : status.status
  const looks: Record<string, [color: string, icon: ReactNode]> = {
    done: ['teal', <IconCheck size={16} />],
    idle: ['gray', <IconInfoCircle size={16} />],
    partial: ['orange', <IconAlertTriangle size={16} />],
  }
  const [color, icon] = looks[end] ?? ['red', <IconAlertTriangle size={16} />]
  const counts = [
    fill(t('updGood'), { n: good }),
    fill(t('updBad'), { n: bad }),
    ...(left > 0 ? [fill(t('updLeft'), { n: left })] : []),
  ]
  return (
    <Alert
      color={color}
      variant="light"
      icon={icon}
      title={t(`updEnd_${end in looks ? end : 'error'}`)}
      role="status"
    >
      <Text size="sm">
        {fill(t('updFinished'), { time: time(status.finished_at) })}
        {total > 0 && ` · ${counts.join(' · ')}`}
      </Text>
      {scope}
      {status.error && (
        <Text size="sm" style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>
          {status.error}
        </Text>
      )}
      <Text size="xs" c="dimmed">
        {fill(t('updStarted'), { time: time(status.started_at) })}
      </Text>
    </Alert>
  )
}
