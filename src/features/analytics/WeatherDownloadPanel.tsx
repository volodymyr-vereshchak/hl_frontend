import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  Anchor,
  Badge,
  Button,
  CloseButton,
  FileButton,
  Group,
  Paper,
  Progress,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
} from '@mantine/core'
import { notifications } from '@mantine/notifications'
import {
  IconAlertTriangle,
  IconCloudDownload,
  IconCopy,
  IconLink,
  IconRefresh,
  IconUpload,
} from '@tabler/icons-react'
import {
  weatherApi,
  type DateRange,
  type WeatherDailyRow,
  type WeatherHourlyRow,
  type WeatherPoint,
  type WeatherSource,
} from '@/api/weather'
import {
  archiveRequestLastDay,
  archiveUrl,
  forecastUrl,
  matchLocations,
  POINTS_PER_REQUEST,
  parseOpenMeteoJson,
  parseWeatherFile,
  planRequests,
  probeArchiveLastDay,
  splitGapsAt,
  weatherFileProblem,
  type ParsedLocation,
  type WeatherRequest,
} from '@/domain/weather/openMeteo'
import { PeriodPicker } from '@/features/archive/PeriodPicker'
import { copyText } from '@/lib/clipboard'
import { useLanguage } from '@/locales/LanguageContext'

/** Rows per POST: nginx caps a request body at 1 MB by default. */
const IMPORT_CHUNK = 2000
/** Waits before each retry of an overloaded Open-Meteo, seconds. */
const RETRY_DELAYS_SEC = [10, 30, 60, 120]
const TRANSIENT_STATUS = new Set([429, 500, 502, 503, 504])

const days = (r: DateRange[]) =>
  r.reduce((s, x) => s + (Date.parse(x.last) - Date.parse(x.first)) / 86_400_000 + 1, 0)

async function importRows(
  pointId: number,
  daily: WeatherDailyRow[],
  hourly: WeatherHourlyRow[],
  source: WeatherSource = 'archive',
) {
  let nd = 0
  let nh = 0
  for (let i = 0; i < daily.length; i += IMPORT_CHUNK) {
    nd += (await weatherApi.import(pointId, daily.slice(i, i + IMPORT_CHUNK), [], source)).daily
  }
  for (let i = 0; i < hourly.length; i += IMPORT_CHUNK) {
    nh += (await weatherApi.import(pointId, [], hourly.slice(i, i + IMPORT_CHUNK), source)).hourly
  }
  return { nd, nh }
}

interface Upload {
  file: string
  locations: ParsedLocation[]
  /** Point id per location; null = not imported. */
  target: (number | null)[]
}

export function WeatherDownloadPanel({ branchId, points }: { branchId: number; points: WeatherPoint[] }) {
  const { t } = useLanguage()
  const qc = useQueryClient()
  const [from, setFrom] = useState<string | null>(null)
  const [to, setTo] = useState<string | null>(null)
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showLinks, setShowLinks] = useState(false)
  const [uploads, setUploads] = useState<Upload[]>([])
  /** Clears the file input, so the same file can be chosen again. */
  const resetFiles = useRef<() => void>(null)

  const plan = useQuery({
    queryKey: ['weather-plan', branchId, from, to, points.map((p) => p.id).join(',')],
    queryFn: () => weatherApi.plan(branchId, from ?? undefined, to ?? undefined),
  })
  // The period starts where the GRS figures from 1С do, up to yesterday —
  // the model needs the weather of every day it has, and the forecast then
  // carries on from today. Without them, the span the line archives cover.
  // Either way it is only a default: the period can be changed.
  useEffect(() => {
    if (!plan.data) return
    const grs = plan.data.grs_first
    if (from == null && (grs ?? plan.data.archive_first)) setFrom(grs ?? plan.data.archive_first)
    if (to == null) {
      const yesterday = new Date()
      yesterday.setDate(yesterday.getDate() - 1)
      const pad = (n: number) => String(n).padStart(2, '0')
      const last = grs
        ? `${yesterday.getFullYear()}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}`
        : plan.data.archive_last
      if (last) setTo(last)
    }
  }, [plan.data, from, to])

  const gaps = useMemo(() => {
    const byId = new Map((plan.data?.points ?? []).map((p) => [p.point_id, p]))
    return points.map((p) => byId.get(p.id) ?? { point_id: p.id, daily: [], hourly: [] })
  }, [plan.data, points])
  // The last day the Open-Meteo archive really has, asked from the browser
  // once on mount and on «Перевірити». An offline server fails it quietly
  // into the fixed estimate (archiveLastDay).
  const probePoint = points[0] ? { lat: points[0].latitude, lon: points[0].longitude } : undefined
  const probe = useQuery({
    queryKey: ['open-meteo-archive-end'],
    queryFn: () => probeArchiveLastDay(probePoint),
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  })
  // The mount probe fails on every visit to an offline server: its fallback
  // reads neutral. Only a «Перевірити» the user asked for may warn.
  const [probeAsked, setProbeAsked] = useState(false)
  // Requests and the «now / later» split stop at the capped bound: days the
  // probe reports past it are preliminary and must not be written as archive.
  const lastDay = archiveRequestLastDay(probe.data)
  const preliminary = probe.data != null && probe.data > lastDay
  const requests = useMemo(() => planRequests(gaps, lastDay), [gaps, lastDay])
  const coords = points.map((p) => ({ lat: p.latitude, lon: p.longitude }))
  const missingTotal = gaps.reduce((s, g) => s + days(g.daily) + days(g.hourly), 0)

  /** «Перевірити»: the plan from our server and the archive's real end. */
  const check = () => {
    refresh()
    setProbeAsked(true)
    void probe.refetch()
  }
  const checking = plan.isFetching || probe.isFetching

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['weather-plan'] })
    void qc.invalidateQueries({ queryKey: ['weather-points'] })
    // What was drawn from the old weather: the forecast panel and the GRS
    // model's analysis. Left alone they kept the old days for minutes while
    // the hours of a day came fresh, and the two disagreed.
    void qc.invalidateQueries({ queryKey: ['weather-forecast'] })
    void qc.invalidateQueries({ queryKey: ['grs-model'] })
  }

  const urlOf = (r: WeatherRequest, format: 'json' | 'csv') =>
    archiveUrl(r.pointIndexes.map((i) => coords[i]), r.kind, r.start, r.end, format)
  const requestLabel = (r: WeatherRequest) =>
    `${r.kind === 'daily' ? t('weatherCoverageDaily') : t('weatherCoverageHourly')} · ${r.start} … ${r.end} · №${
      r.pointIndexes[0] + 1
    }–${r.pointIndexes.at(-1)! + 1}`

  /** GET from Open-Meteo, its refusal reason or "no internet" as the error. */
  /** GET from Open-Meteo. An overload or rate limit is retried after a pause
   *  (RETRY_DELAYS_SEC, the same as the server's); anything else is final. */
  const fetchLocations = async (url: string) => {
    for (let attempt = 0; ; attempt++) {
      let resp: Response
      try {
        resp = await fetch(url)
      } catch (e) {
        if (e instanceof TypeError) throw new Error(t('weatherNoInternet'))
        throw e
      }
      const text = await resp.text()
      if (resp.ok) return parseOpenMeteoJson(text)
      let reason = ''
      try {
        reason = String((JSON.parse(text) as { reason?: string }).reason ?? '')
      } catch {
        // not JSON — the status says it all
      }
      const transient = TRANSIENT_STATUS.has(resp.status) || /overload|too many|limit exceeded|try again/i.test(reason)
      if (!transient || attempt >= RETRY_DELAYS_SEC.length) {
        throw new Error(`Open-Meteo: ${reason || `HTTP ${resp.status}`}`)
      }
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_SEC[attempt] * 1000))
    }
  }

  /**
   * One button for what the internet has: the history the archives are
   * missing, then a fresh forecast — the order the server's own update runs
   * in. Two buttons meant two trips for the same thing, and the forecast was
   * the one forgotten.
   *
   * The two halves fail apart. An overloaded archive must not leave the
   * forecast a day old, and a forecast that cannot be had does not undo the
   * history already written.
   */
  const downloadOnline = async () => {
    setError(null)
    const groups = Math.ceil(points.length / POINTS_PER_REQUEST)
    const total = requests.length + groups
    setBusy({ done: 0, total })
    const problems: string[] = []
    let nd = 0
    let nh = 0
    let fd = 0
    let fh = 0
    try {
      try {
        for (const [k, r] of requests.entries()) {
          const locs = await fetchLocations(urlOf(r, 'json'))
          // Online the order is ours: location i is the i-th point of the request.
          for (const [i, loc] of locs.entries()) {
            const point = points[r.pointIndexes[i]]
            if (!point) continue
            const res = await importRows(point.id, loc.daily, loc.hourly)
            nd += res.nd
            nh += res.nh
          }
          setBusy({ done: k + 1, total })
        }
      } catch (e) {
        problems.push(`${t('weatherCoverageDaily')} / ${t('weatherCoverageHourly')}: ${(e as Error).message}`)
      }
      try {
        for (let g = 0; g < groups; g++) {
          const group = points.slice(g * POINTS_PER_REQUEST, (g + 1) * POINTS_PER_REQUEST)
          const locs = await fetchLocations(forecastUrl(group.map((p) => ({ lat: p.latitude, lon: p.longitude }))))
          for (const [i, loc] of locs.entries()) {
            if (!group[i]) continue
            const res = await importRows(group[i].id, loc.daily, loc.hourly, 'forecast')
            fd += res.nd
            fh += res.nh
          }
          setBusy({ done: requests.length + g + 1, total })
        }
      } catch (e) {
        problems.push(`${t('weatherSourceForecast')}: ${(e as Error).message}`)
      }
      if (problems.length) setError(problems.join('\n'))
      if (nd + nh + fd + fh > 0) {
        notifications.show({
          color: problems.length ? 'yellow' : 'teal',
          message: `${t('weatherImported')}: ${nd} / ${nh} · ${t('weatherForecastImported')}: ${fd} / ${fh}`,
        })
      }
    } finally {
      setBusy(null)
      refresh()
    }
  }

  const onFiles = async (files: File[]) => {
    setError(null)
    // Reset right away: picking the same file again must fire onChange again.
    resetFiles.current?.()
    const next: Upload[] = []
    const problems: string[] = []
    for (const f of files) {
      let text = ''
      try {
        text = await f.text()
        const locations = parseWeatherFile(text)
        const idx = matchLocations(
          locations.map((l) => ({ lat: l.latitude, lon: l.longitude })),
          coords,
          requests.map((r) => r.pointIndexes),
        )
        next.push({ file: f.name, locations, target: idx.map((i) => (i == null ? null : points[i].id)) })
      } catch (e) {
        // A saved Open-Meteo refusal or HTML page says more than "not a CSV".
        const problem = weatherFileProblem(text)
        const why =
          problem?.kind === 'reason'
            ? `Open-Meteo: ${problem.reason}`
            : problem?.kind === 'error'
              ? t('weatherFileIsError')
              : (e as Error).message
        problems.push(`${f.name}: ${why}`)
      }
    }
    if (problems.length) setError(problems.join('\n'))
    setUploads((u) => [...u, ...next])
  }

  const importUploads = async () => {
    setError(null)
    const jobs = uploads.flatMap((u) =>
      u.locations.map((loc, i) => ({ loc, point: u.target[i] })).filter((j) => j.point != null),
    )
    setBusy({ done: 0, total: jobs.length })
    let nd = 0
    let nh = 0
    try {
      for (const [k, j] of jobs.entries()) {
        const res = await importRows(j.point!, j.loc.daily, j.loc.hourly)
        nd += res.nd
        nh += res.nh
        setBusy({ done: k + 1, total: jobs.length })
      }
      notifications.show({ color: 'teal', message: `${t('weatherImported')}: ${nd} / ${nh}` })
      setUploads([])
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
      refresh()
    }
  }

  const pointOptions = points.map((p, i) => ({ value: String(p.id), label: `${i + 1}. ${p.name}` }))

  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap">
          <Text fw={600}>{t('weatherDownload')}</Text>
          <Group gap="md">
            {plan.data?.grs_first && (
              <Text size="xs" c="dimmed">
                {t('weatherGrsSpan')}: {plan.data.grs_first} … {plan.data.grs_last}
              </Text>
            )}
            {plan.data?.archive_first && (
              <Text size="xs" c="dimmed">
                {t('weatherArchiveSpan')}: {plan.data.archive_first} … {plan.data.archive_last}
              </Text>
            )}
          </Group>
        </Group>

        <Group gap="sm" wrap="wrap" align="flex-end">
          {from && to && (
            <PeriodPicker
              withTime={false}
              from={from}
              to={to}
              onChange={({ from: f, to: t2 }) => {
                setFrom(f)
                setTo(t2)
              }}
            />
          )}
          <Button
            size="xs"
            variant="default"
            leftSection={<IconRefresh size={14} />}
            onClick={check}
            loading={checking}
          >
            {t('weatherCheck')}
          </Button>
        </Group>

        <Table.ScrollContainer minWidth={520}>
          <Table verticalSpacing={4}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>#</Table.Th>
                <Table.Th>{t('weatherPointName')}</Table.Th>
                <Table.Th>
                  {t('weatherMissingDays')}: {t('weatherCoverageDaily').toLowerCase()}
                </Table.Th>
                <Table.Th>{t('weatherCoverageHourly').toLowerCase()}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {points.map((p, i) => {
                const g = gaps[i]
                const span = (r: DateRange[]) =>
                  r.length === 1 ? `${r[0].first} … ${r[0].last}` : `${r.length} ×`
                const cell = (r: DateRange[]) => {
                  if (r.length === 0) {
                    return (
                      <Badge size="sm" color="teal" variant="light">
                        0
                      </Badge>
                    )
                  }
                  const { now, later } = splitGapsAt(r, lastDay)
                  return (
                    <Stack gap={0} title={r.map((x) => `${x.first}…${x.last}`).join('\n')}>
                      {now.length > 0 && (
                        <Text size="xs">
                          {t('weatherGapNow')}:{' '}
                          <Text span size="xs" ff="monospace" fw={600}>
                            {days(now)}
                          </Text>{' '}
                          <Text span size="xs" ff="monospace" c="dimmed">
                            ({span(now)})
                          </Text>
                        </Text>
                      )}
                      {later.length > 0 && (
                        <Text size="xs" c="dimmed">
                          {t('weatherGapLater')}:{' '}
                          <Text span size="xs" ff="monospace">
                            {days(later)}
                          </Text>
                        </Text>
                      )}
                    </Stack>
                  )
                }
                return (
                  <Table.Tr key={p.id}>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {i + 1}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{p.name}</Text>
                    </Table.Td>
                    <Table.Td>{cell(g.daily)}</Table.Td>
                    <Table.Td>{cell(g.hourly)}</Table.Td>
                  </Table.Tr>
                )
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>

        {missingTotal === 0 ? (
          <Text size="sm" c="teal">
            {t('weatherNothingMissing')}
          </Text>
        ) : (
          <Text size="xs" c="dimmed">
            {requests.length} {t('weatherRequests')}
          </Text>
        )}
        <Text size="xs" c={probeAsked && probe.isError && !probe.isFetching ? 'orange' : 'dimmed'}>
          {probe.isFetching && !probe.data
            ? t('weatherArchiveProbing')
            : probe.data
              ? `${t('weatherArchiveUntil').replace('{date}', probe.data)}${
                  preliminary ? ` · ${t('weatherArchivePreliminary').replace('{date}', lastDay)}` : ''
                } · ${t('weatherArchiveLaterNote')}`
              : t('weatherArchiveProbeFailed')}
        </Text>

        {error && (
          <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />}>
            <Text size="sm" style={{ whiteSpace: 'pre-line' }}>
              {error}
            </Text>
          </Alert>
        )}
        {busy && <Progress value={(busy.done / Math.max(1, busy.total)) * 100} animated />}

        <Group gap="sm" wrap="wrap">
          {/* Never disabled: with no history missing it still brings the
              forecast up to date. */}
          <Button
            size="sm"
            leftSection={<IconCloudDownload size={16} />}
            onClick={downloadOnline}
            loading={!!busy}
            disabled={points.length === 0}
          >
            {t('weatherOnline')}
          </Button>
          <Button
            size="sm"
            variant="light"
            leftSection={<IconLink size={16} />}
            onClick={() => setShowLinks((s) => !s)}
          >
            {t('weatherOffline')}
          </Button>
          <FileButton
            resetRef={resetFiles}
            onChange={(f) => void onFiles(f)}
            accept=".csv,.json,text/csv,application/json" multiple>
            {(props) => (
              <Button size="sm" variant="light" leftSection={<IconUpload size={16} />} {...props}>
                {t('weatherUploadFiles')}
              </Button>
            )}
          </FileButton>
        </Group>

        {showLinks && requests.length === 0 && (
          <Paper withBorder radius="sm" p="sm" bg="var(--hlv-surface-2, transparent)">
            <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
              <Text size="xs" c="teal">
                {t('weatherAllAvailable')}
              </Text>
              <CloseButton size="sm" onClick={() => setShowLinks(false)} aria-label={t('close')} />
            </Group>
          </Paper>
        )}
        {showLinks && requests.length > 0 && (
          <Paper withBorder radius="sm" p="sm" bg="var(--hlv-surface-2, transparent)">
            <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" mb="xs">
              <Text size="xs" c="dimmed">
                {t('weatherOfflineHint')}
              </Text>
              <CloseButton size="sm" onClick={() => setShowLinks(false)} aria-label={t('close')} />
            </Group>
            <ScrollArea.Autosize mah={240}>
              <Stack gap={4}>
                {requests.map((r, i) => (
                  <Anchor key={i} size="xs" href={urlOf(r, 'csv')} target="_blank" rel="noreferrer">
                    {requestLabel(r)}
                  </Anchor>
                ))}
              </Stack>
            </ScrollArea.Autosize>
            <Button
              mt="xs"
              size="xs"
              variant="default"
              leftSection={<IconCopy size={14} />}
              onClick={async () => {
                const ok = await copyText(requests.map((r) => urlOf(r, 'csv')).join('\n'))
                notifications.show({ message: ok ? t('copied') : 'Не вдалося скопіювати', color: ok ? 'teal' : 'red' })
              }}
            >
              {t('weatherCopyLinks')}
            </Button>
          </Paper>
        )}

        {uploads.length > 0 && (
          <Paper withBorder radius="sm" p="sm">
            <Table.ScrollContainer minWidth={560}>
              <Table verticalSpacing={4}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('weatherFileLocation')}</Table.Th>
                    <Table.Th>{t('weatherCoordinates')}</Table.Th>
                    <Table.Th>{t('weatherCoverageDaily')}</Table.Th>
                    <Table.Th>{t('weatherCoverageHourly')}</Table.Th>
                    <Table.Th>→</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {uploads.flatMap((u, ui) =>
                    u.locations.map((loc, li) => (
                      <Table.Tr key={`${ui}-${li}`}>
                        <Table.Td>
                          <Text size="xs" lineClamp={1} title={u.file}>
                            {u.file} #{li}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" ff="monospace">
                            {loc.latitude.toFixed(3)}, {loc.longitude.toFixed(3)}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">{loc.daily.length}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">{loc.hourly.length}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Select
                            size="xs"
                            w={240}
                            clearable
                            data={pointOptions}
                            value={u.target[li] != null ? String(u.target[li]) : null}
                            onChange={(v) =>
                              setUploads((all) =>
                                all.map((x, xi) =>
                                  xi === ui
                                    ? { ...x, target: x.target.map((tg, ti) => (ti === li ? (v ? Number(v) : null) : tg)) }
                                    : x,
                                ),
                              )
                            }
                          />
                        </Table.Td>
                      </Table.Tr>
                    )),
                  )}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
            <Group justify="flex-end" mt="xs" gap="xs">
              <Button size="xs" variant="default" onClick={() => setUploads([])}>
                {t('cancel')}
              </Button>
              <Button size="xs" onClick={importUploads} loading={!!busy}>
                {t('weatherImport')}
              </Button>
            </Group>
          </Paper>
        )}
      </Stack>
    </Paper>
  )
}
