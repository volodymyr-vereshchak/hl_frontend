import { lazy, Suspense, useCallback, useEffect, useMemo, type ReactNode } from 'react'
import { useLocalStorage } from '@mantine/hooks'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  IconAlertTriangle,
  IconCalendar,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconClockHour4,
  IconInfoCircle,
  IconPencil,
} from '@tabler/icons-react'
import { useSearchParams } from 'react-router-dom'
import type { ArchiveRow } from '@/api/entities'
import { columnValues, fold } from '@/domain/aggregate'
import { getContractHour } from '@/domain/commercialDay'
import { countersUnknown } from '@/domain/counters'
import { hoursOfDays, type EventSpan } from '@/domain/eventRange'
import {
  asChoice,
  isMonthPeriod,
  parseChoice,
  periodLength,
  resolvePeriod,
  stepPeriod,
  type GasPeriod,
  type PeriodChoice,
  type PeriodKind,
} from '@/domain/gasPeriod'
import {
  buildSlots,
  coverage,
  expectedDays,
  expectedHours,
  gasDayOfHour,
  firstDue,
  hourKey,
  lastDue,
  lastPossible,
  periodKey,
  trimSlots,
  type Slot,
} from '@/domain/missingPeriods'
import { normalizeUnit, PRESSURE_UNIT_DEFAULT, SWITCHABLE_UNITS } from '@/domain/pressureUnits'
import { cellFixMark } from '@/domain/volumeFix'
import { inOneUnit, reportedUnit, useArchiveData } from '@/features/archive/useArchiveData'
import { useLastPeriod } from '@/features/overview/useOverviewData'
import { fmtDateTime } from '@/lib/lastDataTime'
import { fill, plural } from '@/lib/text'
import { TOPOLOGY_KEYS } from '@/lib/topologyKeys'
import { useGasDay } from '@/lib/useGasDay'
import { useSlow } from '@/lib/useSlow'
import { useLanguage } from '@/locales/LanguageContext'
import { useSelectionStore } from '@/store/selectionStore'
import { DEFAULT_PAGE_UNIT, pageOfDay, periodPages, type PageUnit } from '@/domain/periodPaging'
import { Pager } from './Pager'
import { Stats } from './Stats'
import { ArchiveList } from './ArchiveList'
import { extraColumns, hasCounters, mobileColumns, type MobileColumn } from './columns'
import {
  clock,
  cx,
  dayIn,
  fullDay,
  hourText,
  monthTitle,
  nf,
  rangeLabel,
  spansYears,
  weekday,
} from './format'
import { LinePicker, useBranchContent } from './LinePicker'
import { MobileScreen } from './MobileScreen'
import { useMobileStore } from './mobileStore'
import { archivePath, eventsPath, SUMMARY, useMobileNav, type EventType } from './nav'
import { useEventPage, useEventPageSize } from './useEventPage'
import {
  ConnectionBanner,
  EmptyState,
  FailureState,
  Pick,
  ScreenSkeleton,
  Segmented,
  type SheetContent,
} from './parts'
import { PeriodPanel } from './PeriodSheet'
import { screenState } from './screenState'
import { useArchiveLine } from './useArchiveLine'
import s from './mobile.module.css'

type View = 'table' | 'chart'

// recharts is the largest library of the phone interface: only the chart view
// downloads it.
const ArchiveChart = lazy(() => import('./ArchiveChart'))

function PeriodBar({
  kind,
  period,
  today,
  onChange,
  onOpen,
}: {
  kind: PeriodKind
  period: GasPeriod
  today: string
  onChange: (period: PeriodChoice) => void
  onOpen: () => void
}) {
  const { t } = useLanguage()
  const single = period.from === period.to
  const start = clock(getContractHour())
  const range = rangeLabel(period, 'end')
  const days = periodLength(period)

  let title = range
  let note = rangeLabel(period, 'none')
  if (kind === 'hourly') {
    if (single) {
      title = `${fullDay(period.from)}, ${weekday(period.from)}`
      note =
        period.from === today
          ? `${start}–${start} · ${t('mOngoing')}`
          : fill(t('mGasDay'), { from: start, to: start })
    } else {
      note = `${days} ${plural(days, t('mGasDays'))}`
    }
  } else if (isMonthPeriod(period, today)) {
    title = monthTitle(period.from)
  } else {
    note = `${days} ${plural(days, t('mGasDays'))}`
  }

  return (
    <div className={s.period}>
      <button
        type="button"
        className={cx(s.iconBtn, s.square)}
        onClick={() => onChange(asChoice(stepPeriod(period, -1, kind, today), kind, today))}
        aria-label={t('mPreviousPeriod')}
      >
        <IconChevronLeft size={20} />
      </button>
      <button type="button" className={s.periodMain} onClick={onOpen}>
        <IconCalendar size={20} />
        <div>
          <div className={s.bold}>{title}</div>
          <div className={cx(s.xs, s.dim)}>{note}</div>
        </div>
        <IconChevronDown size={20} />
      </button>
      <button
        type="button"
        className={cx(s.iconBtn, s.square)}
        disabled={period.to >= today}
        onClick={() => onChange(asChoice(stepPeriod(period, 1, kind, today), kind, today))}
        aria-label={t('mNextPeriod')}
      >
        <IconChevronRight size={20} />
      </button>
    </div>
  )
}

/** Total of the period and how much of it is really there. */
function SummaryCard({
  kind,
  period,
  today,
  slots,
  rows,
  newest,
  onOpen,
}: {
  kind: PeriodKind
  period: GasPeriod
  today: string
  /** From the first record to the last. */
  slots: Slot[]
  rows: ArchiveRow[]
  /** Key of the newest record known of any line. */
  newest: string | null
  onOpen: () => void
}) {
  const { t } = useLanguage()
  const hourly = kind === 'hourly'
  const { present, expected, missing } = coverage(slots)
  const total = fold(columnValues(rows, 'volume'), 'sum')
  const ongoing = hourly && period.to === today

  // The list ends with the last record; a line that has stopped is told by this.
  const first = slots[0].key
  const last = slots[slots.length - 1].key
  const late = first > firstDue(period, kind)
  const now = new Date()
  const ended = last < lastDue(period, kind, today, now, newest)
  // The last record is still on its way: said, but not as a fault.
  const awaited = !ended && !ongoing && last < lastPossible(period, kind, today, now)
  const moment = (key: string) => (hourly ? `${fullDay(key)} ${hourText(key)}` : fullDay(key))
  let reach: string | null = null
  if (late && (ended || awaited)) reach = fill(t('mRecordsRange'), { from: moment(first), to: moment(last) })
  else if (ended || awaited) reach = `${t('mLastRecord')}: ${moment(last)}`
  else if (late) reach = `${t('mFirstRecord')}: ${moment(first)}`

  const units = hourly ? t('unitHourShort') : plural(missing, t('mDaysAccusative'))
  const missingText = `${fill(t('mMissing'), { n: missing })} ${units}`
  const incomplete = t('mSumIncomplete')
  const closed = period.to < today
  let note = ongoing ? t('mDayOngoing') : t('mNoGaps')
  // While the day runs the sum is incomplete anyway, gaps or not.
  if (missing) {
    note = ongoing ? `${t('mDayOngoing')}. ${missingText}` : `${missingText} — ${incomplete}`
  } else if (reach && !ongoing) {
    // No holes, yet the records do not fill the period. One still running, or
    // waiting for its last record, has its line above and may yet fill up.
    note = closed && (late || ended) ? incomplete[0].toUpperCase() + incomplete.slice(1) : ''
  }
  const warnNote = missing > 0 || (ended && closed)

  return (
    <button type="button" className={s.hero} onClick={onOpen}>
      <div className={s.cap}>
        {t(hourly && period.from === period.to ? 'mVolumeForDay' : 'mVolumeForPeriod')}
      </div>
      <div className={cx(s.cap, s.heroRight)}>{t(hourly ? 'mHoursWithData' : 'mDaysWithData')}</div>
      <div className={s.big} style={{ fontSize: 22 }}>
        {nf(total, Math.abs(total ?? 0) >= 1000 ? 0 : 2)}{' '}
        <span className={cx(s.unit, s.sm)}>{t('volumeUnit')}</span>
      </div>
      <div className={cx(s.heroRight, s.num, s.bold)} style={{ fontSize: 16, alignSelf: 'end' }}>
        {fill(t('mOutOf'), { n: present, total: expected })}
      </div>
      {reach && (
        <div
          className={cx(s.heroFull, ended ? s.warn : s.dim)}
          style={{ flexWrap: 'nowrap', gap: 4, alignItems: 'center' }}
        >
          {ended && <IconAlertTriangle size={14} style={{ flex: 'none' }} />}
          {reach}
        </div>
      )}
      <div
        className={s.heroFull}
        style={{ flexWrap: 'nowrap', justifyContent: 'space-between', alignItems: 'center' }}
      >
        <span
          className={warnNote ? s.warn : s.dim}
          style={{ display: 'flex', gap: 4, alignItems: 'center' }}
        >
          {missing > 0 && <IconAlertTriangle size={14} />}
          {note}
        </span>
        <span className={cx(s.accent, s.bold)}>{t('summaryRow')}</span>
      </div>
    </button>
  )
}

/** Says why the counters are dashes. */
function CountersNote({ className }: { className?: string }) {
  const { t } = useLanguage()
  return (
    <div className={cx(s.xs, s.warn, s.countersNote, className)} role="note">
      <IconInfoCircle size={14} />
      {t('countersUnknown')}
    </div>
  )
}

/** null is a count that could not be loaded, undefined one still on its way. */
type Counter = number | null | undefined

/** A value of a sheet; with `onOpen`, a way to what is behind it. */
function KvRow({
  label,
  value,
  onOpen,
}: {
  label: ReactNode
  value: ReactNode
  onOpen?: () => void
}) {
  const cells = (
    <>
      <span className={s.kvLabel}>{label}</span>
      <span className={s.num}>{value}</span>
    </>
  )
  if (!onOpen) return <div className={s.kv}>{cells}</div>
  return (
    <button type="button" className={cx(s.kv, s.kvOpen)} onClick={onOpen}>
      {cells}
      <IconChevronRight size={20} />
    </button>
  )
}

function CounterRows({
  edits,
  alarms,
  onOpen,
}: {
  edits: Counter
  alarms: Counter
  /** Opens the list behind a counter. */
  onOpen?: (type: EventType) => void
}) {
  const { t } = useLanguage()
  // Nothing is behind a 0; behind an unknown count there may be something.
  const text = (n: Counter) => (n === undefined ? '…' : nf(n, 0))
  const open = (type: EventType, n: Counter) => (onOpen && n !== 0 ? () => onOpen(type) : undefined)
  return (
    <>
      <KvRow
        label={
          <>
            <IconPencil size={14} />
            {t('changesCount')}
          </>
        }
        value={text(edits)}
        onOpen={open('edit', edits)}
      />
      <KvRow
        label={
          <>
            <IconAlertTriangle size={14} />
            {t('alarmsCount')}
          </>
        }
        value={text(alarms)}
        onOpen={open('sys', alarms)}
      />
      {(edits === null || alarms === null) && <CountersNote />}
    </>
  )
}

function SummaryBody({
  rows,
  columns,
  counters,
}: {
  rows: ArchiveRow[]
  columns: MobileColumn[]
  counters: ReactNode
}) {
  const { t } = useLanguage()
  const sum = (key: string) => fold(columnValues(rows, key), 'sum')
  return (
    <>
      {columns.map((c) => {
        const digits = (v: number) => (Math.abs(v) >= 1e4 ? 0 : c.digits)
        const total = sum(c.key)
        return (
          <div key={c.key} className={s.summaryItem}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <span className={cx(s.bold, s.sm)}>
                {c.label}
                {c.unit && <span className={s.unit}>, {c.unit}</span>}
              </span>
              {c.summable && (
                <span className={cx(s.xs, s.dim)}>
                  {t('aggregateSum')}{' '}
                  <span
                    className={cx(s.num, s.bold)}
                    style={{ fontSize: 16, color: 'var(--mantine-color-text)' }}
                  >
                    {nf(total, digits(total ?? 0))}
                  </span>
                </span>
              )}
            </div>
            <Stats values={columnValues(rows, c.key)} digits={digits} />
          </div>
        )
      })}
      {counters}
    </>
  )
}

/**
 * The alarms and changes of the whole period. Not the counters of the rows
 * added up: an event of a day or an hour that has no record is on no row.
 */
function PeriodCounters({
  lineId,
  span,
  onOpen,
}: {
  lineId: number | null
  span: EventSpan
  onOpen: (type: EventType) => void
}) {
  const [size] = useEventPageSize()
  const first = { lineId, span, size, page: 0, enabled: true }
  const edits = useEventPage({ type: 'edit', ...first })
  const alarms = useEventPage({ type: 'sys', ...first })
  const count = (q: typeof edits): Counter =>
    q.data ? q.data.total : q.error || q.fetchStatus === 'paused' ? null : undefined
  return <CounterRows edits={count(edits)} alarms={count(alarms)} onOpen={onOpen} />
}

/**
 * The newest gas day among the daily archives already loaded for lines of the
 * same kind; the kinds arrive by different ways. Nothing is asked for it.
 */
function newestDaily(qc: QueryClient, lineKind: string | undefined): string | null {
  let newest: string | null = null
  const loaded = qc.getQueriesData<ArchiveRow[]>({
    queryKey: ['archive', 'daily'],
    predicate: (q) => q.queryKey[3] === lineKind,
  })
  for (const [, rows] of loaded) {
    const last = rows?.findLast((r) => r.period)
    const key = last && periodKey(String(last.period), 'daily')
    if (key && (!newest || key > newest)) newest = key
  }
  return newest
}

/** Daily or hourly archive of one line. */
export function MobileArchivePage({ kind }: { kind: PeriodKind }) {
  const { t } = useLanguage()
  const qc = useQueryClient()
  const { sheet, openSheet, closeSheet, replace, drill } = useMobileNav()
  const selectLine = useSelectionStore((st) => st.selectLine)
  const {
    setPeriod,
    unit: unitChoice,
    setUnit,
    pageUnits,
    setPageUnit,
    pages,
    setPage,
    openDays,
    setDayOpen,
  } = useMobileStore()
  const [params] = useSearchParams()
  const today = useGasDay()
  const hourly = kind === 'hourly'

  const { id: lineId, meta, tree } = useArchiveLine(params.get('line'))

  const choice = useMemo(() => parseChoice(params, kind, today), [params, kind, today])
  const { from, to } = resolvePeriod(choice, kind, today)
  const period = useMemo(() => ({ from, to }), [from, to])
  useEffect(() => setPeriod(kind, choice), [choice, kind, setPeriod])
  const span: EventSpan = hourly ? hoursOfDays(period) : { ...period, kind }

  const range = useMemo(() => ({ fromDate: period.from, toDate: period.to }), [period])
  const archive = useArchiveData({ lineId, meta, type: kind, range, enabled: true })
  const heartbeat = useLastPeriod()

  // ── Rows in one pressure unit, as on the desktop ──
  const raw = archive.data
  const storedUnit =
    reportedUnit(raw) ?? normalizeUnit(meta?.pressure_unit) ?? PRESSURE_UNIT_DEFAULT
  const unitSwitchable = meta?.kind === 'dpd'
  const displayUnit =
    unitSwitchable && unitChoice?.lineId === lineId ? unitChoice!.unit : storedUnit
  const rows = useMemo(
    () => (raw ? inOneUnit(raw, displayUnit, storedUnit) : undefined),
    [raw, displayUnit, storedUnit],
  )
  const columns = useMemo(
    () => (meta ? mobileColumns({ ...meta, pressure_unit: displayUnit }, kind, t) : []),
    [meta, displayUnit, kind, t],
  )

  // ── Expected periods ──
  const lastPeriod = heartbeat.data
  const slots = useMemo(() => {
    // Only between the first record and the last: see `trimSlots`.
    const last = rows?.findLast((r) => r.period)
    if (!rows || !last) return []
    const expected =
      kind === 'hourly'
        ? expectedHours(period, periodKey(String(last.period), kind))
        : expectedDays(period, today)
    return trimSlots(buildSlots(rows, expected, kind))
  }, [rows, kind, period, today])

  // ── Pages of the list ──
  // A page of another line, period or size is no page of this one: the list
  // starts again from the newest.
  const pageUnit: PageUnit = pageUnits[kind] ?? DEFAULT_PAGE_UNIT[kind]
  // Of the gas days that have data, so that no page is empty.
  const dayOf = (key: string | undefined) => (key && hourly ? gasDayOfHour(key) : key)
  const firstDay = dayOf(slots[0]?.key)
  const lastDay = dayOf(slots[slots.length - 1]?.key)
  const pageList = useMemo(
    () => (firstDay && lastDay ? periodPages({ from: firstDay, to: lastDay }, pageUnit) : []),
    [firstDay, lastDay, pageUnit],
  )
  // The period as chosen: "the last 7 days" is the same choice on the next gas day.
  const preset = 'preset' in choice ? choice.preset : null
  const listScope = `${lineId}|${preset ?? `${from}|${to}`}`
  const pageScope = `${listScope}|${pageUnit}`
  const stored = pages[kind]
  const pageIndex = pageOfDay(
    pageList,
    stored?.scope === pageScope ? stored.day : null,
    preset !== 'month' && preset !== 'last-month',
  )
  const goPage = (index: number) =>
    setPage(kind, pageScope, index > 0 ? pageList[index].to : null)

  // ── Reader's choices ──
  const [view, setView] = useLocalStorage<View>({
    sync: false,
    key: `hlv-m-archive-view-${kind}`,
    defaultValue: 'table',
    getInitialValueInEffect: false,
  })
  const [extraKey, setExtraKey] = useLocalStorage<string>({
    sync: false,
    key: 'hlv-m-archive-column',
    defaultValue: 'temperature',
    getInitialValueInEffect: false,
  })
  const extras = extraColumns(columns)
  const extra =
    extras.find((c) => c.key === extraKey) ?? extras.find((c) => c.key === 'temperature')

  // ── State of the screen ──
  // While the line is still being looked up, that is what the screen waits for.
  const main = meta ? archive : tree
  const state = screenState(main, heartbeat)
  const slow = useSlow(state.body === 'loading')
  const noLine = !meta && !!tree.data

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['hourly-last-period'] })
    void qc.invalidateQueries({
      queryKey: meta ? ['archive', kind, lineId] : TOPOLOGY_KEYS.tree,
    })
    // The lists behind the counters, or they would be shorter than the new ones.
    void qc.invalidateQueries({ queryKey: ['archive', 'events'] })
  }

  // The address changes in place: Back leaves the screen, not the last period.
  const setPeriodTo = (next: PeriodChoice) => replace(archivePath(kind, lineId, next))
  const pickLine = (line: { id: number; meta: typeof meta }) => {
    selectLine(line.id, line.meta)
    replace(archivePath(kind, line.id, choice))
  }

  // By position: the archive may hold one hour twice, and a search by time
  // would keep landing on the first of them.
  const openRow = useCallback(
    (row: ArchiveRow) =>
      openSheet({ k: 'row', period: String(row.period), index: rows?.indexOf(row) ?? -1 }),
    [openSheet, rows],
  )
  const onDayOpen = useCallback(
    (day: string, open: boolean) => setDayOpen(listScope, day, open),
    [setDayOpen, listScope],
  )
  const openColumn = useCallback(() => openSheet({ k: 'column' }), [openSheet])
  const openUnit = useCallback(() => openSheet({ k: 'unit' }), [openSheet])

  // ── Sheets ──
  const branchContent = useBranchContent(tree.data ?? [], () =>
    sheet?.k === 'branch' && sheet.from === 'picker' ? openSheet({ k: 'picker' }) : closeSheet(),
  )

  const rowContent = (stamp: string, index: number): SheetContent | null => {
    // A refresh may have moved the rows; then the stamp finds it again.
    const i = rows?.[index]?.period === stamp ? index : (rows?.findIndex((r) => r.period === stamp) ?? -1)
    if (!rows || !meta || i < 0) return null
    const row = rows[i]
    const key = periodKey(stamp, kind)
    const mark = cellFixMark('volume', row, kind)
    const openHours = () =>
      drill('daily', key, archivePath('hourly', lineId, { from: key, to: key }))
    const neighbour = (other: ArchiveRow | undefined, label: string, icon: ReactNode) => (
      <button
        type="button"
        className={cx(s.iconBtn, s.square)}
        style={{ width: 48, height: 48 }}
        disabled={!other}
        aria-label={label}
        onClick={() => other && openRow(other)}
      >
        {icon}
      </button>
    )
    return {
      title: (
        <>
          <span className={s.num}>
            {fullDay(key)}
            {hourly && ` ${hourText(key)}`}
          </span>
          {!hourly && <span className={s.dim}>, {weekday(key)}</span>}
        </>
      ),
      body: (
        <>
          {mark && (
            <div className={cx(s.alert, mark.tone === 'zeroed' ? s.alertRed : s.alertAmber)}>
              <IconInfoCircle size={20} />
              <div>{mark.hint}</div>
            </div>
          )}
          {columns.map((c) => (
            <KvRow
              key={c.key}
              label={c.label}
              value={
                <>
                  {nf(row[c.key], c.digits)} <span className={s.unit}>{c.unit}</span>
                </>
              }
              onOpen={!hourly && c.key === 'volume' ? openHours : undefined}
            />
          ))}
          {hasCounters(meta) && (
            <CounterRows
              edits={row.edit_counts}
              alarms={row.sys_counts}
              onOpen={(type) => drill(kind, key, eventsPath(type, lineId, key))}
            />
          )}
        </>
      ),
      footer: (
        <>
          {neighbour(rows[i - 1], t('mEarlier'), <IconChevronLeft size={20} />)}
          {neighbour(rows[i + 1], t('mLater'), <IconChevronRight size={20} />)}
          {hourly ? (
            <button type="button" className={s.btn} onClick={closeSheet}>
              {t('close')}
            </button>
          ) : (
            <button
              type="button"
              className={cx(s.btn, s.primary)}
              onClick={openHours}
            >
              <IconClockHour4 size={20} />
              {fill(t('mHoursFor'), { date: dayIn(key, period) })}
            </button>
          )}
        </>
      ),
    }
  }

  const sheetContent = (): SheetContent | null => {
    switch (sheet?.k) {
      case 'branch':
        return branchContent
      case 'picker':
        return {
          title: t('nodeListTitle'),
          full: true,
          body: tree.data ? (
            <LinePicker tree={tree.data} lineId={lineId} inSheet onPick={pickLine} />
          ) : tree.error ? (
            <FailureState
              state={screenState(tree, heartbeat)}
              onRetry={() => void tree.refetch()}
            />
          ) : (
            <ScreenSkeleton rows={10} />
          ),
        }
      case 'period':
        return {
          title: t('selectPeriod'),
          body: (
            <PeriodPanel kind={kind} period={period} today={today} onApply={setPeriodTo} />
          ),
        }
      case 'row':
        return rowContent(sheet.period, sheet.index)
      case 'summary':
        return rows && meta
          ? {
              title: t('mPeriodSummary'),
              body: (
                <SummaryBody
                  rows={rows}
                  columns={columns}
                  counters={
                    hasCounters(meta) && (
                      <PeriodCounters
                        lineId={lineId}
                        span={span}
                        onOpen={(type) =>
                          drill(kind, SUMMARY, eventsPath(type, lineId, span.from, span.to))
                        }
                      />
                    )
                  }
                />
              ),
            }
          : null
      case 'column':
        return {
          title: t('mColumnMetric'),
          body: extras.map((c) => (
            <Pick
              key={c.key}
              on={c === extra}
              onClick={() => {
                setExtraKey(c.key)
                closeSheet()
              }}
            >
              {c.label}
              {c.unit && `, ${c.unit}`}
            </Pick>
          )),
        }
      case 'unit': {
        // The unit on screen is always offered, even one nobody switches to.
        const units = SWITCHABLE_UNITS.includes(displayUnit)
          ? SWITCHABLE_UNITS
          : [displayUnit, ...SWITCHABLE_UNITS]
        return {
          title: t('pressureUnits'),
          body: units.map((u) => (
            <Pick
              key={u}
              on={u === displayUnit}
              onClick={() => {
                if (lineId != null) setUnit(lineId, u)
                closeSheet()
              }}
            >
              {u}
            </Pick>
          )),
        }
      }
      default:
        return null
    }
  }

  const body = () => {
    if (noLine) return <LinePicker tree={tree.data!} lineId={null} onPick={pickLine} />
    if (state.body === 'loading') return <ScreenSkeleton rows={10} />
    if (state.body !== 'data' || !rows) {
      return (
        <FailureState
          state={state}
          note={meta ? t('mPeriodNotLoaded') : undefined}
          onRetry={refresh}
        />
      )
    }
    if (slots.length === 0) {
      return (
        <EmptyState
          title={t('noDataForPeriod')}
          action={
            <button type="button" className={s.btn} onClick={() => openSheet({ k: 'period' })}>
              {t('mChangePeriod')}
            </button>
          }
        >
          {t('mPickOtherPeriod')}
        </EmptyState>
      )
    }
    return (
      <>
        <SummaryCard
          kind={kind}
          period={period}
          today={today}
          slots={slots}
          rows={rows}
          newest={hourly ? (lastPeriod ? hourKey(lastPeriod) : null) : newestDaily(qc, meta?.kind)}
          onOpen={() => openSheet({ k: 'summary' })}
        />
        <div data-archive-top />
        <Segmented<View>
          value={view}
          options={[
            { value: 'table', label: t('table') },
            { value: 'chart', label: t('chart') },
          ]}
          onChange={setView}
        />
        {view === 'table' && countersUnknown(rows) && <CountersNote className={s.countersNoteTable} />}
        {view === 'table' ? (
          <>
            {pageList.length > 1 && (
              <Pager
                kind={kind}
                pages={pageList}
                index={pageIndex}
                unit={pageUnit}
                onIndex={goPage}
                onUnit={(u) => setPageUnit(kind, u)}
              />
            )}
            <ArchiveList
              slots={slots}
              kind={kind}
              columns={columns}
              extra={extra}
              today={today}
              withYear={spansYears(period)}
              page={pageList.length > 1 ? pageList[pageIndex] : undefined}
              openDays={openDays?.scope === listScope ? openDays.days : undefined}
              onDayOpen={onDayOpen}
              onRow={openRow}
              onPickExtra={openColumn}
              onPickUnit={unitSwitchable ? openUnit : undefined}
            />
            {pageList.length > 1 && (
              <div className={s.pagerBottom}>
                <Pager
                  kind={kind}
                  pages={pageList}
                  index={pageIndex}
                  unit={pageUnit}
                  units={false}
                  onIndex={(i) => {
                    goPage(i)
                    // The next page is read from its top.
                    document
                      .querySelector('[data-archive-top]')
                      ?.scrollIntoView({ block: 'start' })
                  }}
                  onUnit={(u) => setPageUnit(kind, u)}
                />
              </div>
            )}
          </>
        ) : (
          <Suspense fallback={<ScreenSkeleton rows={6} />}>
            <ArchiveChart
              // A finger position means nothing on another line or period.
              key={`${lineId}|${period.from}|${period.to}`}
              slots={slots}
              kind={kind}
              period={period}
              meta={meta!}
              columns={columns}
              title={meta?.name ?? ''}
              full={sheet?.k === 'chart'}
              sheetOpen={!!sheet && sheet.k !== 'chart'}
              onExpand={(auto) => openSheet({ k: 'chart', auto })}
              onClose={closeSheet}
            />
          </Suspense>
        )}
      </>
    )
  }

  return (
    <MobileScreen
      screen={kind}
      title={meta?.name ?? t('mPickLine')}
      onTitle={() => openSheet({ k: 'picker' })}
      sub={
        lastPeriod ? (
          <>
            {t('lastUpdate')} <span className={s.num}>{fmtDateTime(lastPeriod)}</span>
          </>
        ) : (
          t(heartbeat.fetchStatus === 'fetching' ? 'loading' : 'mNotLoaded')
        )
      }
      onRefresh={refresh}
      refreshing={main.fetchStatus === 'fetching'}
      banner={
        <ConnectionBanner
          state={state}
          slow={slow}
          updatedAt={main.dataUpdatedAt}
          onRetry={refresh}
        />
      }
      ready={!!rows}
      sheet={sheetContent()}
    >
      {meta && (
        <PeriodBar
          kind={kind}
          period={period}
          today={today}
          onChange={setPeriodTo}
          onOpen={() => openSheet({ k: 'period' })}
        />
      )}
      {body()}
    </MobileScreen>
  )
}
