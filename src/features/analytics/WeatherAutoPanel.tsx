import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Badge, Button, Collapse, Group, Paper, Stack, Switch, Text } from '@mantine/core'
import { TimeInput } from '@mantine/dates'
import { notifications } from '@mantine/notifications'
import { IconAlertTriangle, IconPlayerPlay } from '@tabler/icons-react'
import { weatherAutoApi, type WeatherAuto } from '@/api/weather'
import { useLanguage } from '@/locales/LanguageContext'
import { describeAutoStatus } from './weatherAutoStatus'

const KEY = ['weather-auto'] as const

/** The server's stamps are naive local ISO: `new Date('YYYY-MM-DDTHH:mm:ss')`
 *  without a zone already reads them as local time. */
const fmt = (iso: string | null, locale: string) =>
  iso ? new Date(iso).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' }) : '—'

/**
 * The server downloads the missing weather by itself once a day. Needs the
 * SERVER to reach the internet — the manual download below stays for one that
 * cannot.
 */
export function WeatherAutoPanel() {
  const { t, getLocale } = useLanguage()
  const qc = useQueryClient()
  const status = useQuery({
    queryKey: KEY,
    queryFn: weatherAutoApi.get,
    // Follow a run while it lasts; otherwise a minute is plenty.
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 3000 : 60_000),
  })
  const [time, setTime] = useState('12:00')
  useEffect(() => {
    if (status.data) setTime(status.data.refresh_time)
  }, [status.data?.refresh_time]) // eslint-disable-line react-hooks/exhaustive-deps

  const apply = (data: WeatherAuto) => {
    qc.setQueryData(KEY, data)
    if (data.status !== 'running') {
      void qc.invalidateQueries({ queryKey: ['weather-points'] })
      void qc.invalidateQueries({ queryKey: ['weather-plan'] })
      void qc.invalidateQueries({ queryKey: ['weather-forecast'] })
      void qc.invalidateQueries({ queryKey: ['grs-model'] })
    }
  }
  const save = useMutation({
    mutationFn: weatherAutoApi.save,
    onSuccess: apply,
    onError: (e: Error) => notifications.show({ message: e.message, color: 'red' }),
  })
  const run = useMutation({
    mutationFn: weatherAutoApi.runNow,
    onSuccess: apply,
    onError: (e: Error) => notifications.show({ message: e.message, color: 'red' }),
  })

  // A run that just finished refreshes the coverage shown on this page.
  const st = status.data
  const [wasRunning, setWasRunning] = useState(false)
  useEffect(() => {
    if (st?.status === 'running') setWasRunning(true)
    else if (wasRunning && st) {
      setWasRunning(false)
      void qc.invalidateQueries({ queryKey: ['weather-points'] })
      void qc.invalidateQueries({ queryKey: ['weather-plan'] })
      void qc.invalidateQueries({ queryKey: ['weather-forecast'] })
      void qc.invalidateQueries({ queryKey: ['grs-model'] })
    }
  }, [st, wasRunning, qc])

  const enabled = !!st?.auto_enabled
  /** A stamp already past means "on the scheduler's next tick" (~2 min). */
  const when = (iso: string) =>
    new Date(iso).getTime() <= Date.now() ? t('weatherAutoSoon') : fmt(iso, getLocale())

  const said = st ? describeAutoStatus(st, t, when) : { failure: null, running: null }

  const badge =
    st?.status === 'running' ? (
      <Badge color="blue" variant="light">
        {said.running ?? t('weatherAutoRunning')}
      </Badge>
    ) : st?.status === 'done' ? (
      <Badge color="teal" variant="light">
        {t('weatherAutoDone')}
      </Badge>
    ) : st?.status === 'error' ? (
      <Badge color="red" variant="light">
        {t('weatherAutoFailed')}
      </Badge>
    ) : (
      <Badge color="gray" variant="light">
        {t('weatherAutoNever')}
      </Badge>
    )

  const timeValid = /^([01]\d|2[0-3]):[0-5]\d$/.test(time)

  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap">
          <Text fw={600}>{t('weatherAutoTitle')}</Text>
          <Switch
            checked={enabled}
            onChange={(e) => save.mutate({ auto_enabled: e.currentTarget.checked })}
            disabled={!st || save.isPending}
            label={t('weatherAutoSwitch')}
            labelPosition="left"
          />
        </Group>
        <Text size="xs" c="dimmed">
          {t('weatherAutoHint')}
        </Text>

        <Collapse expanded={enabled}>
          <Stack gap="sm">
            <Group gap="md" wrap="wrap" align="center">
              <Group gap="xs" wrap="nowrap">
                <Text size="sm">{t('weatherAutoEnable')}</Text>
                <TimeInput
                  size="xs"
                  w={110}
                  value={time}
                  onChange={(e) => setTime(e.currentTarget.value)}
                  onBlur={() => {
                    if (timeValid && time !== st?.refresh_time) save.mutate({ refresh_time: time })
                  }}
                  error={!timeValid}
                  disabled={!st}
                  aria-label={t('weatherAutoTime')}
                />
              </Group>
              <Button
                size="xs"
                variant="light"
                leftSection={<IconPlayerPlay size={14} />}
                onClick={() => run.mutate()}
                loading={run.isPending || st?.status === 'running'}
                disabled={!st}
              >
                {t('weatherAutoRunNow')}
              </Button>
              {badge}
            </Group>

            {st && st.started_at && (
              <Text size="xs" c="dimmed">
                {t('weatherAutoLast')}: {fmt(st.started_at, getLocale())}
                {st.finished_at && ` → ${fmt(st.finished_at, getLocale())}`}
                {st.result && ` · ${t('weatherImported')}: ${st.result}`}
              </Text>
            )}
            {st?.status === 'error' && (st.error || said.failure) && (
              <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />}>
                {said.failure && (
                  <Text size="xs" fw={600} mb={st.error ? 4 : 0}>
                    {said.failure}
                  </Text>
                )}
                {st.error && (
                  <Text size="xs" style={{ wordBreak: 'break-word' }}>
                    {st.error}
                  </Text>
                )}
              </Alert>
            )}
            {st?.status !== 'error' && st?.next_run_at && (
              <Text size="xs" c="dimmed">
                {t('weatherAutoNextRun')}: {when(st.next_run_at)}
              </Text>
            )}
          </Stack>
        </Collapse>
      </Stack>
    </Paper>
  )
}
