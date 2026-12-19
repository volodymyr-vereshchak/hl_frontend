import { startTransition, useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Paper,
  Stack,
  Text,
  Loader,
  Center,
  Alert,
  Box,
  Divider,
  Group,
  SegmentedControl,
} from '@mantine/core'
import { useLocalStorage } from '@mantine/hooks'
import { notifications } from '@mantine/notifications'
import { IconAlertTriangle, IconInfoCircle } from '@tabler/icons-react'
import { useSelectionStore } from '@/store/selectionStore'
import { useHotkeys } from '@/lib/hotkeys'
import { useLanguage } from '@/locales/LanguageContext'
import { getArchiveColumns, eventTypeLabel } from '@/domain/archiveColumns'
import { commercialHourlyRange } from '@/domain/commercialDay'
import { countersUnknown } from '@/domain/counters'
import { DP_UNIT_DEFAULT, normalizeUnit, PRESSURE_UNIT_DEFAULT } from '@/domain/pressureUnits'
import { TablePagination, type PageSizeOption } from '@/components/TablePagination'
import { CheckboxFilter } from '@/components/CheckboxFilter'
import { DEFAULT_PERIOD_PAGE_SIZE, PERIOD_PAGE_SIZES } from '@/domain/periodPaging'
import type { ArchiveType } from '@/types'
import { TreeView } from './TreeView'
import { GroupVolumes } from './GroupVolumes'
import { linesOfGroup, useTreeData } from './useTreeData'
import { DateRangeControls } from './DateRangeControls'
import { ArchiveTable } from './ArchiveTable'
import { ArchiveChart } from './ArchiveChart'
import {
  inOneUnit,
  reportedUnit,
  useArchiveData,
  useArchivePage,
  useArchiveTypeOptions,
  isPagedArchive,
  fetchFullArchive,
} from './useArchiveData'
import { useEnterpriseOverlay, applyOverlay } from './useEnterpriseOverlay'
import { exportArchiveToExcel, exportWithEnterpriseBreakdown } from './exportArchive'

const VALID: ArchiveType[] = ['daily', 'hourly', 'sys', 'edit', 'param']

const hasTimePart = (s: string) => /\d{2}:\d{2}/.test(s)

/** Expand a date-only range to the commercial day window: D 07:00 → (D+1) 06:00. */
function commercialWindow(fromDate: string, toDate: string) {
  const win = commercialHourlyRange(fromDate.slice(0, 10), toDate.slice(0, 10))
  return { fromDate: win.from.replace('T', ' '), toDate: win.to.replace('T', ' ') }
}

// Height reserved for app header (56) + main padding + the single-line toolbar.
/** Tree + pane fill the screen; nothing else sits below them. */
const SPLIT_HEIGHT = 'calc(100dvh - 150px)'

/**
 * sys/edit stay on plain row counts — their rows are events, not periods, and
 * they page on the server. The two period archives share their page spans with
 * the enterprise poll; see domain/periodPaging.
 */
const PAGE_SIZES: Partial<Record<ArchiveType, { value: number; labelKey: string }[]>> =
  PERIOD_PAGE_SIZES
const DEFAULT_PAGE_SIZE: Record<ArchiveType, number> = {
  ...DEFAULT_PERIOD_PAGE_SIZE,
  sys: 50,
  edit: 50,
  param: 50,
}
/** Parameters return one record per line, so there is never a second page. */
const isClientPaged = (type: ArchiveType) => type === 'daily' || type === 'hourly'

/** Locale keys for the archive name that goes into the file name. */
const FILE_NAME_KEY: Record<ArchiveType, string> = {
  daily: 'dailyArchiveFile',
  hourly: 'hourlyArchiveFile',
  sys: 'systemArchiveFile',
  edit: 'editArchiveFile',
  param: 'parametersFile',
}

/** Anything a file name cannot carry (or that makes it awkward to type). */
const sanitizeForFileName = (s: string) =>
  s
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 60)

export function ArchivePage() {
  const { type } = useParams<{ type: string }>()
  const { t } = useLanguage()
  const {
    lineId,
    lineMeta,
    groupSel,
    dateRange,
    dateFilterEnabled,
    setDateRange,
    setDateFilterEnabled,
  } = useSelectionStore()
  const [searchParams] = useSearchParams()

  // Deep links: ?fromDate=&toDate=(&filter=1) preselect the period.
  const qsFrom = searchParams.get('fromDate')
  const qsTo = searchParams.get('toDate')
  const qsFilter = searchParams.get('filter')
  useEffect(() => {
    if (qsFrom && qsTo) setDateRange({ fromDate: qsFrom, toDate: qsTo })
    if (qsFilter === '1') setDateFilterEnabled(true)
  }, [qsFrom, qsTo, qsFilter, setDateRange, setDateFilterEnabled])

  // Time-based archives default to the commercial day window (07:00 → 06:00):
  // widen a date-only range to those bounds when entering such a view.
  const needsTime = type === 'hourly' || type === 'sys' || type === 'edit'
  useEffect(() => {
    if (!needsTime || qsFrom) return
    if (hasTimePart(dateRange.fromDate) || hasTimePart(dateRange.toDate)) return
    setDateRange(commercialWindow(dateRange.fromDate, dateRange.toDate))
  }, [needsTime, qsFrom, dateRange.fromDate, dateRange.toDate, setDateRange])

  // An unknown :type redirects, but only AFTER the hooks below have run —
  // bailing out early would change the hook count between renders and crash
  // React on the way out. `daily` is a stand-in for that one render.
  const validType = type && VALID.includes(type as ArchiveType) ? (type as ArchiveType) : null
  const archiveType = validType ?? 'daily'

  const restricted =
    lineMeta && lineMeta.kind !== 'physical' && !['daily', 'hourly'].includes(archiveType)

  // A tree node stands for its physical lines. Only the daily and hourly
  // archives can show them together — the others are per-line events, and a
  // column of them per line would say nothing about the node.
  const { data: tree } = useTreeData()
  const groupLines = useMemo(() => linesOfGroup(tree, groupSel), [tree, groupSel])
  const groupType = archiveType === 'daily' || archiveType === 'hourly' ? archiveType : null
  const showGroup = !!groupSel && !!groupType

  /**
   * Event codes the sys/edit table is narrowed to; empty = every code.
   *
   * Dropped when the archive or the line changes, because the codes on offer
   * are the ones THAT line's calculator emits — carrying a selection across
   * would silently filter the next line by codes it never produces. A change
   * of period keeps it: the reader is following the same kind of event.
   */
  const [typeIds, setTypeIds] = useState<number[]>([])
  useEffect(() => setTypeIds([]), [archiveType, lineId])

  /** Identifies what is on screen: a change to any part restarts the paging. */
  const loadKey =
    `${archiveType}|${lineId}|${groupSel?.kind}${groupSel?.id}` +
    `|${dateRange.fromDate}|${dateRange.toDate}|${typeIds.join(',')}`
  const enabled = !!lineId && !!lineMeta && dateFilterEnabled && !restricted
  const paged = isPagedArchive(archiveType)
  // Table or chart in the same pane — no scrolling to reach the plot. Kept per
  // archive type: the daily view and the hourly view are used differently.
  const [view, setView] = useLocalStorage<'table' | 'chart'>({
    sync: false,
    key: `hlv-archive-view-${archiveType}`,
    defaultValue: 'table',
  })
  // Not remembered between lines: the unit a line is read in starts as the
  // unit its own newest record reports, and the header switch overrides that
  // for as long as the line is open.
  const [unitChoice, setUnitChoice] = useState<string | null>(null)
  const clientPaged = isClientPaged(archiveType)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useLocalStorage({
    sync: false,
    key: `hlv-archive-pagesize-${archiveType}`,
    defaultValue: DEFAULT_PAGE_SIZE[archiveType],
  })
  // A new period (or archive, or line) starts at its first page.
  useEffect(() => setPage(1), [loadKey])
  // …and a new line is read in its own unit again.
  useEffect(() => setUnitChoice(null), [lineId])
  const pageSizeOptions: PageSizeOption[] | undefined = useMemo(
    () => PAGE_SIZES[archiveType]?.map((s) => ({ value: s.value, label: t(s.labelKey) })),
    [archiveType, t],
  )

  const full = useArchiveData({
    lineId,
    meta: lineMeta,
    type: archiveType,
    range: dateRange,
    enabled,
  })
  const pageQuery = useArchivePage({
    lineId,
    meta: lineMeta,
    type: archiveType,
    range: dateRange,
    enabled,
    typeIds,
    page,
    pageSize,
  })
  const typeOptionsQuery = useArchiveTypeOptions({
    lineId,
    meta: lineMeta,
    type: archiveType,
    range: dateRange,
    enabled,
  })
  const typeOptions = useMemo(
    () =>
      (typeOptionsQuery.data ?? []).map((o) => ({
        value: String(o.type_id),
        label: eventTypeLabel(o.name),
        count: o.count,
      })),
    [typeOptionsQuery.data],
  )
  /** sys/edit only, and only once there is something to choose between. */
  const showTypeFilter = paged && typeOptions.length > 1

  const rawRows = paged ? pageQuery.data?.items : full.data
  const total = paged ? (pageQuery.data?.total ?? 0) : (rawRows?.length ?? 0)
  const isLoading = paged ? pageQuery.isLoading : full.isLoading
  const error = paged ? pageQuery.error : full.error
  // The daily and hourly archives are always paged, whatever the range: the
  // control belongs to the view, not to how much happened to come back, and a
  // bar that appears and disappears with the data is worse than a quiet one.
  const showPagination = total > 0 && (paged || clientPaged)

  // Enterprise (промисловість) overlay — daily/hourly only.
  const canOverlay = archiveType === 'daily' || archiveType === 'hourly'
  // No confirmation on the switch: the overlay reads the same DPD archive table
  // in Postgres that everything else does (`live` is off), so a long period is
  // a database read like any other. Only ranges the archive has never covered
  // reach the DPD API at all, and that is a backfill, not the normal path.
  const overlay = useEnterpriseOverlay(canOverlay ? lineId : null, lineMeta, archiveType, dateRange)
  // Memoised because ArchiveTable is memoised and says so: "Callers must keep
  // the props referentially stable." applyOverlay maps every row into a new
  // object, so without this the overlay — the heaviest mode there is — handed
  // the table a fresh array on every render and undid the ~0.8s optimisation.
  // What the rows are stored in: what the newest of them reports, and for
  // rows that report nothing — a physical line's, whose unit is a setting
  // rather than a column — the line's own.
  const lineUnit = normalizeUnit(lineMeta?.pressure_unit)
  const storedUnit = reportedUnit(rawRows) ?? lineUnit ?? PRESSURE_UNIT_DEFAULT
  // And what to show them in: that same unit, until the reader says otherwise
  // in the column header. Only a DPD line has that switch: its records carry
  // the corrector's unit, as an enterprise's do. A ГРС line's archive comes
  // from hostlibs with no unit at all — the line's setting is the unit.
  const unitSwitchable = lineMeta?.kind === 'dpd'
  const displayUnit = (unitSwitchable ? unitChoice : null) ?? storedUnit

  const rows = useMemo(() => {
    const base =
      canOverlay && overlay.enabled && rawRows
        ? applyOverlay(rawRows, overlay.byPeriod, archiveType, overlay.fixByPeriod)
        : rawRows
    return base ? inOneUnit(base, displayUnit, storedUnit) : base
  }, [
    canOverlay,
    overlay.enabled,
    overlay.byPeriod,
    overlay.fixByPeriod,
    rawRows,
    archiveType,
    displayUnit,
    storedUnit,
  ])
  // Everything below (table, chart, export) reads units off `meta`, and after
  // the conversion above every row is in one — so say which.
  const meta = useMemo(
    () => (lineMeta ? { ...lineMeta, pressure_unit: displayUnit } : lineMeta),
    [lineMeta, displayUnit],
  )

  const showChart = canOverlay && view === 'chart' && !!rows?.length
  // Once the chart has been opened it stays in the tree, hidden.
  const [chartMounted, setChartMounted] = useState(false)
  useEffect(() => {
    if (showChart) setChartMounted(true)
  }, [showChart])


  // The group pane registers its own exporter; the toolbar has one button.
  const [groupExport, setGroupExport] = useState<(() => void) | null>(null)
  /**
   * Stored through an updater, not passed straight in: `setState(fn)` treats a
   * function as an UPDATER and calls it, so handing the exporter over ran the
   * export — a click on a tree node downloaded a file. The extra `() =>` is
   * what makes React store the function instead of invoking it.
   *
   * `useCallback` matters too: the pane registers in an effect keyed on this
   * identity, and an unstable one would re-register on every render.
   */
  const handleExportReady = useCallback((fn: (() => void) | null) => {
    setGroupExport(() => fn)
  }, [])
  const canExport = showGroup ? !!groupExport : !!rows && rows.length > 0
  const runExport = async () => {
    if (!rows || !meta || !lineId) return
    const columns = getArchiveColumns({
      archiveType,
      isVirtualLine: meta.kind === 'virtual',
      isDpdLine: meta.kind === 'dpd',
      lineUnits: meta,
      showOutputPressure: meta.kind === 'physical' && !meta.is_high_pressure && !meta.meter,
      pressureUnit: meta.pressure_unit || PRESSURE_UNIT_DEFAULT,
      dpUnit: meta.dp_unit || DP_UNIT_DEFAULT,
      t,
    })
    // Paged archives export the whole range, not just the visible page.
    const data = paged
      ? await fetchFullArchive(lineId, archiveType, dateRange, typeIds)
      : rows
    // Name the file after the line, not its database id: a folder of exports
    // should be readable without looking anything up.
    const lineName = sanitizeForFileName(meta.name || `#${lineId}`)
    const fileBase = `${t(FILE_NAME_KEY[archiveType])}_${lineName}`
    const note = countersUnknown(data) ? t('countersUnknown') : undefined
    // With the overlay on, export a per-enterprise breakdown instead.
    if (canOverlay && overlay.enabled) {
      await exportWithEnterpriseBreakdown(
        data,
        columns,
        archiveType,
        `${fileBase}_${t('enterpriseFile')}`,
        lineId,
        meta.kind === 'virtual',
        dateRange,
        note,
      )
      return
    }
    exportArchiveToExcel(data, columns, archiveType, fileBase, note)
  }

  const handleExport = async () => {
    try {
      if (showGroup) {
        groupExport?.()
        return
      }
      await runExport()
    } catch (e) {
      // Without this the whole export failed silently — the enterprise
      // breakdown fetches from the API, and that request can 400 or time out.
      notifications.show({
        color: 'red',
        title: t('exportError'),
        message: (e as Error).message,
      })
    }
  }

  /**
   * Clicking a daily volume opens that commercial day's hourly archive in a NEW
   * TAB, leaving the daily view exactly as it was — the point of the drill-down
   * is to look at one day's hours WHILE keeping the month in front of you, and
   * navigating in place meant coming back and re-picking the period every time.
   *
   * The window is passed through the deep-link params rather than the store:
   * a new tab reads its own state at load, and `?fromDate&toDate` is the
   * contract that already exists for that (see the effect at the top). It has
   * to carry the widened commercial window (07:00 → 06:00), because a range
   * that arrives through the query string is taken as given and not widened
   * again. `filter=1` opens it with the data already loading.
   *
   * The line itself needs no parameter: the selection is persisted, so the new
   * tab starts on the same one.
   */
  const drillHref = useCallback((day: string) => {
    const win = commercialWindow(day, day)
    const qs = new URLSearchParams({
      fromDate: win.fromDate,
      toDate: win.toDate,
      filter: '1',
    })
    return `/archive/hourly?${qs}`
  }, [])

  /**
   * Shortcuts for this screen's four controls. Alt-combinations throughout, so
   * they keep working while the cursor sits in the tree's search box and cannot
   * be typed by accident; the brackets are matched by position as well as by
   * character, because a Cyrillic layout puts other letters there.
   *
   * Registered here rather than in the global table: these mean nothing on the
   * other screens, and a shortcut that silently does nothing is worse than one
   * that does not exist.
   */
  const lastPage = Math.max(1, Math.ceil(total / pageSize))
  useHotkeys([
    {
      alt: true,
      key: ['f', 'F'],
      code: ['KeyF'],
      run: () => setDateFilterEnabled(!dateFilterEnabled),
    },
    {
      alt: true,
      key: ['e', 'E'],
      code: ['KeyE'],
      enabled: canExport,
      run: () => void handleExport(),
    },
    {
      alt: true,
      key: ['g', 'G'],
      code: ['KeyG'],
      enabled: canOverlay && !!rows?.length,
      run: () => startTransition(() => setView(view === 'chart' ? 'table' : 'chart')),
    },
    {
      key: ['['],
      code: ['BracketLeft'],
      enabled: showPagination && page > 1,
      run: () => setPage(page - 1),
    },
    {
      key: [']'],
      code: ['BracketRight'],
      enabled: showPagination && page < lastPage,
      run: () => setPage(page + 1),
    },
  ])

  if (!validType) return <Navigate to="/overview" replace />

  const titleMap: Record<ArchiveType, string> = {
    daily: t('dailyArchive'),
    hourly: t('hourlyArchive'),
    edit: t('editArchive'),
    sys: t('systemArchive'),
    param: t('parameters'),
  }

  return (
    <Stack gap="sm">
      <DateRangeControls
        title={
          showGroup ? `${titleMap[archiveType]} — ${groupSel.name}` : titleMap[archiveType]
        }
        kindBadge={lineMeta && lineMeta.kind !== 'physical' ? lineMeta.kind : null}
        onExport={handleExport}
        canExport={canExport}
        withTime={archiveType === 'hourly' || archiveType === 'sys' || archiveType === 'edit'}
        overlay={canOverlay && lineId ? overlay : undefined}
      />

      {/* Tree + table row: full viewport height, each scrolls internally. */}
      <Box style={{ display: 'flex', gap: 'var(--mantine-spacing-md)', height: SPLIT_HEIGHT, minHeight: 360 }}>
        <Paper
          withBorder
          radius="md"
          style={{ width: 420, flexShrink: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
        >
          <Text fw={600} px="sm" pt="sm" size="sm" tt="uppercase" c="dimmed">
            {t('nodeListTitle')}
          </Text>
          <Box style={{ flex: 1, minHeight: 0, padding: 'var(--mantine-spacing-sm)' }}>
            <TreeView fill />
          </Box>
        </Paper>

        <Paper
          withBorder
          radius="md"
          style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
        >
          {showGroup && groupType ? (
            <GroupVolumes
              sel={groupSel}
              lines={groupLines}
              type={groupType}
              range={dateRange}
              enabled={dateFilterEnabled}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              pageSizes={pageSizeOptions}
              onExportReady={handleExportReady}
            />
          ) : groupSel ? (
            <Alert color="amber" variant="light" icon={<IconInfoCircle size={16} />} m="sm">
              {t('groupOnlyDailyHourly')}
            </Alert>
          ) : restricted ? (
            <Alert color="amber" variant="light" icon={<IconInfoCircle size={16} />} m="sm">
              {t('virtualLinesSupportOnlyDailyHourly')}
            </Alert>
          ) : !lineId ? (
            <Center style={{ flex: 1 }}>
              <Text c="dimmed">{t('selectLines')}</Text>
            </Center>
          ) : !dateFilterEnabled ? (
            <Center style={{ flex: 1 }}>
              <Text c="dimmed">{t('activateDate')}</Text>
            </Center>
          ) : isLoading ? (
            <Center style={{ flex: 1 }}>
              <Loader color="petrol" />
            </Center>
          ) : error ? (
            <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />} m="sm">
              {(error as Error).message}
            </Alert>
          ) : rows && meta ? (
            <>
              {/* daily/hourly only: the other archives have nothing to plot. */}
              {canOverlay && rows.length > 0 && (
                <Group
                  px="sm"
                  py={6}
                  style={{ borderBottom: '1px solid var(--hlv-border)', flexShrink: 0 }}
                >
                  {/* The heavy part of the switch is mounting the chart (~450ms
                      of render for a month of hourly points). startTransition
                      lets React paint the control immediately and do that work
                      after, so the click never feels swallowed. */}
                  <SegmentedControl
                    size="xs"
                    value={view}
                    onChange={(v) => startTransition(() => setView(v as 'table' | 'chart'))}
                    data={[
                      { value: 'table', label: t('table') },
                      { value: 'chart', label: t('chart') },
                    ]}
                  />
                </Group>
              )}
              {countersUnknown(rows) && (
                <Alert
                  color="amber"
                  variant="light"
                  icon={<IconInfoCircle size={16} />}
                  m="xs"
                  py={6}
                  style={{ flexShrink: 0 }}
                >
                  {t('countersUnknown')}
                </Alert>
              )}
              {/* sys/edit: narrow the events to the kinds being investigated.
                  Rendered from the period's own code list, not from the loaded
                  page, and shown even when the filter left nothing — otherwise
                  the only way back from an empty table would be to guess. */}
              {showTypeFilter && (
                <Group
                  px="sm"
                  py={6}
                  gap="xs"
                  wrap="wrap"
                  style={{ borderBottom: '1px solid var(--hlv-border)', flexShrink: 0 }}
                >
                  <CheckboxFilter
                    label={archiveType === 'sys' ? t('operationType') : t('editType')}
                    options={typeOptions}
                    value={typeIds.map(String)}
                    onChange={(v) => setTypeIds(v.map(Number))}
                    searchPlaceholder={t('searchEventType')}
                    width={380}
                  />
                  {typeIds.length > 0 && (
                    <Text size="xs" c="dimmed">
                      {t('records')}: {total.toLocaleString('uk-UA')}
                    </Text>
                  )}
                </Group>
              )}
              {/*
                The table is HIDDEN, not unmounted, when the chart is shown. A
                month of hourly data is ~750 rows; re-mounting them on every
                switch cost ~1s of blocked main thread, which read as "the table
                is loading again". Kept mounted, switching back is instant.
              */}
              <Box style={{ flex: 1, minHeight: 0, display: showChart ? 'none' : 'block' }}>
                <ArchiveTable
                  rows={rows}
                  type={archiveType}
                  meta={meta}
                  onPressureUnit={unitSwitchable ? setUnitChoice : undefined}
                  overlay={canOverlay && overlay.enabled && !!overlay.byPeriod}
                  drillHref={drillHref}
                  /* sys/edit arrive one page at a time from the server; the
                     others hold the whole period and page it here. */
                  page={clientPaged ? page : undefined}
                  pageSize={clientPaged ? pageSize : undefined}
                />
              </Box>
              {/* Mounted on first use and then kept: re-creating the plot on
                  every switch cost about a second each way. */}
              {chartMounted && (
                <Box
                  style={{
                    flex: showChart ? 1 : undefined,
                    minHeight: 0,
                    display: showChart ? 'flex' : 'none',
                    flexDirection: 'column',
                  }}
                >
                  <ArchiveChart
                    rows={rows}
                    type={archiveType}
                    meta={meta}
                    overlay={overlay.enabled && !!overlay.byPeriod}
                    embedded
                  />
                </Box>
              )}
              {showPagination && (
                <>
                  <Divider />
                  <TablePagination
                    page={page}
                    pageSize={pageSize}
                    total={total}
                    onPageChange={setPage}
                    onPageSizeChange={setPageSize}
                    shownLabel={`${t('records')}: ${total.toLocaleString('uk-UA')}`}
                    pageSizes={pageSizeOptions}
                  />
                </>
              )}
            </>
          ) : null}
        </Paper>
      </Box>
    </Stack>
  )
}
