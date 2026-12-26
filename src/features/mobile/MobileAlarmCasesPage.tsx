import { useEffect, useRef } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { IconChevronRight, IconExternalLink, IconEyeOff } from '@tabler/icons-react'
import type { AlarmCase, AlarmCases } from '@/api/notify'
import { useLastPeriod } from '@/features/overview/useOverviewData'
import { ApiError } from '@/lib/apiClient'
import { useSlow } from '@/lib/useSlow'
import { useLanguage } from '@/locales/LanguageContext'
import { alarmName, dataTime, durationText, lastHourOf, spanText } from './alarmFormat'
import { Moment, StateTag, useUnder } from './alarmParts'
import { cx, nf } from './format'
import { labelsOf } from './lineNames'
import { MobileScreen } from './MobileScreen'
import { eventsPath, useMobileNav } from './nav'
import { RowPager } from './Pager'
import { ConnectionBanner, EmptyState, FailureState, ScreenSkeleton, StateMessage } from './parts'
import { screenState } from './screenState'
import { alarmsPath, alarmView, useAlarmCases, useChoiceEpoch, useKnownSummary } from './useAlarms'
import { EVENT_PAGE_SIZES, useEventPageSize, useOpenPage } from './useEventPage'
import s from './mobile.module.css'

const hourOf = (stamp: string) => stamp.slice(0, 13)
const later = (a: string, b: string) => (a > b ? a : b)

/** The archive of alarms over the hours from `from` to `to`, whole. */
function archiveOf(data: AlarmCases, from: string | null, to: string | null): string | null {
  const start = from ?? data.window_from
  const end = to ? hourOf(to) : data.data_until && lastHourOf(data.data_until)
  if (!start || !end) return null
  return eventsPath('sys', data.line.line_id, hourOf(start), later(hourOf(start), end))
}

/**
 * The archive of the whole span. What is going on may have begun long before
 * the last update, or in the hour not finished yet: the list on screen has to
 * be in it.
 */
function spanArchive(data: AlarmCases): string | null {
  if (!data.period_from || !data.period_to) return null
  const starts = data.items.map((c) => c.start ?? data.window_from ?? data.period_from!)
  const from = starts.reduce((a, b) => (a < b ? a : b), data.period_from)
  const ends = [
    lastHourOf(data.period_to),
    ...(data.data_until ? [lastHourOf(data.data_until)] : []),
    ...data.items.flatMap((c) => [c.start, c.end]).flatMap((at) => (at ? [hourOf(at)] : [])),
  ]
  return archiveOf(data, from, ends.reduce(later))
}

function CaseRow({
  item,
  data,
  onOpen,
}: {
  item: AlarmCase
  data: AlarmCases
  onOpen: (path: string) => void
}) {
  const { t } = useLanguage()
  const path = archiveOf(data, item.start, item.end)
  return (
    <button
      type="button"
      className={cx(s.caseRow, item.ongoing && s.alarmOngoing)}
      onClick={() => path && onOpen(path)}
    >
      <Moment stamp={item.start} edge={data.window_from} seconds />
      {item.end ? (
        <Moment stamp={item.end} edge={null} seconds />
      ) : (
        <span className={s.caseLive}>{t('mCaseOngoing')}</span>
      )}
      <span className={s.bold}>{durationText(item.duration_s, t)}</span>
      <IconChevronRight size={20} />
      {data.event_names.length > 1 && <span className={s.caseEvent}>{item.name}</span>}
    </button>
  )
}

function CasesCard({ data }: { data: AlarmCases }) {
  const { t } = useLanguage()
  const { line, event_names: names } = data
  // Called as in the summary it was opened from.
  const listed = useKnownSummary(data.period, data.scope)?.alarms.flatMap((a) => a.lines) ?? []
  const name = labelsOf([...listed, line]).get(line.line_id)
  return (
    <div className={s.card}>
      <div className={s.alarmName}>
        <span className={s.caseLine}>{name}</span>
        {data.count > 0 && <StateTag ongoing={data.ongoing} />}
      </div>
      <div className={cx(s.xs, s.dim)}>
        {data.scope === 'all' && `${line.branch_name} · `}
        {line.lumg_name}
      </div>
      {names.length === 1 && (
        <div className={s.sm} style={{ marginTop: 6 }}>
          {names[0]}
        </div>
      )}
      <div className={s.caseTotals}>
        <span>
          <span className={s.cap}>{t('mColTimes')}</span>
          <b className={s.num}>{nf(data.count, 0)}</b>
        </span>
        <span>
          <span className={s.cap}>{t('mColTotalTime')}</span>
          <b>{durationText(data.total_s, t)}</b>
        </span>
        <span>
          <span className={s.cap}>{t('mLongest')}</span>
          <b>{durationText(data.longest_s, t)}</b>
        </span>
      </div>
      <div className={cx(s.xs, s.dim)} style={{ marginTop: 8 }}>
        {data.period === 'last' ? t('mLastUpdateSpan') : spanText(data, t)}
      </div>
    </div>
  )
}

const idOf = (value: string | null) =>
  value && /^[1-9]\d{0,14}$/.test(value) ? Number(value) : null

/** The separate alarms behind one line of the summary. */
export function MobileAlarmCasesPage() {
  const { pathname, search } = useLocation()
  const { replace } = useMobileNav()
  const [params] = useSearchParams()
  const alarmId = idOf(params.get('type'))
  const lineId = idOf(params.get('line'))
  const { period, scope } = alarmView(params)
  const epoch = useChoiceEpoch()
  const lost = alarmId == null || lineId == null
  const under = alarmsPath(period, scope)
  useEffect(() => {
    if (lost) replace(under)
  }, [lost, replace, under])
  if (lost) return null
  const address = pathname + search
  return (
    <CasesScreen
      // With another choice, nothing of the old list is kept either.
      key={scope === 'mine' ? `${epoch} ${address}` : address}
      address={address}
      view={{ alarmId, lineId, period, scope }}
      under={under}
    />
  )
}

function CasesScreen({
  address,
  view,
  under,
}: {
  address: string
  view: Omit<Parameters<typeof useAlarmCases>[0], 'size' | 'page'>
  under: string
}) {
  const { t, currentLanguage } = useLanguage()
  const { openFrom, goBack } = useMobileNav()
  const heartbeat = useLastPeriod()
  useUnder('alarms', under)

  const [size, setSize] = useEventPageSize()
  const [page, setPage] = useOpenPage(address, size)
  const query = useAlarmCases({ ...view, size, page })
  const waiting = query.isPlaceholderData
  // The rows of the page before do not stand in for one that is not being loaded.
  const data = waiting && query.fetchStatus === 'paused' ? undefined : query.data
  /** The last answer about this list: a page that fails still has its card and pager. */
  const last = useRef<{ data: AlarmCases; at: number } | null>(null)
  if (data && !waiting) last.current = { data, at: query.dataUpdatedAt }
  const known = data ?? last.current?.data

  // Fewer pages than there were: the last of them.
  const lastPage = Math.max(0, Math.ceil((known?.total ?? 0) / size) - 1)
  const beyond = !!data && !waiting && page > lastPage
  useEffect(() => {
    if (beyond) setPage(lastPage)
  })

  const updatedAt = waiting ? (last.current?.at ?? 0) : query.dataUpdatedAt
  const state = screenState({ ...query, data, dataUpdatedAt: updatedAt }, heartbeat)
  const slow = useSlow(state.body === 'loading' || (waiting && !!data))
  const refresh = () => void query.refetch()
  // The line was taken away from the user, or the alarm from the preset.
  const gone = query.error instanceof ApiError && query.error.status === 404
  const shown = gone ? undefined : known
  const open = (path: string) => openFrom('alarmCases', path)

  const list = () => {
    if (state.body === 'loading') return <ScreenSkeleton rows={6} twoLine />
    if (!data) return <FailureState state={state} onRetry={refresh} />
    if (!data.total) return <EmptyState title={t('mNoAlarms')} />
    return (
      <div className={cx(s.table, waiting && s.eventsLoading)} aria-busy={waiting}>
        <div className={s.caseHead}>
          <span>{t('mColStart')}</span>
          <span>{t('mColEnd')}</span>
          <span>{t('mColDuration')}</span>
        </div>
        {data.items.map((item, i) => (
          <CaseRow key={`${item.key}#${i}`} item={item} data={data} onOpen={open} />
        ))}
      </div>
    )
  }

  const body = () => {
    if (gone)
      return (
        <StateMessage
          icon={<IconEyeOff size={40} stroke={1.5} />}
          title={t('mLineGone')}
          action={
            <button type="button" className={cx(s.btn, s.primary)} onClick={goBack}>
              {t('mToAlarms')}
            </button>
          }
        >
          {t('mLineGoneHint')}
        </StateMessage>
      )
    if (!shown) return list()
    const pager = { total: shown.total, size, index: Math.min(page, lastPage) }
    return (
      <>
        <CasesCard data={shown} />
        <div data-cases-top />
        {shown.total > EVENT_PAGE_SIZES[0] && (
          <RowPager
            {...pager}
            onIndex={setPage}
            onSize={(next) => {
              setPage(page)
              setSize(next)
            }}
          />
        )}
        {list()}
        {lastPage > 0 && !!data && (
          <div className={s.pagerBottom}>
            <RowPager
              {...pager}
              onIndex={(next) => {
                setPage(next)
                // The next page is read from its top.
                document.querySelector('[data-cases-top]')?.scrollIntoView({ block: 'start' })
              }}
            />
          </div>
        )}
      </>
    )
  }

  const archive = shown && spanArchive(shown)
  const until = shown && (shown.data_until ?? shown.as_of)
  return (
    <MobileScreen
      screen="alarmCases"
      title={shown ? alarmName(shown.alarm, currentLanguage) : t('mAlarms')}
      sub={
        until ? (
          <>
            {t('mDataAsOf')} <span className={s.num}>{dataTime(until)}</span>
          </>
        ) : (
          t(state.body === 'loading' ? 'loading' : 'mNotLoaded')
        )
      }
      onRefresh={refresh}
      refreshing={query.fetchStatus === 'fetching'}
      banner={
        !gone && (
          <ConnectionBanner state={state} slow={slow} updatedAt={updatedAt} onRetry={refresh} />
        )
      }
      ready={!!data}
      sheet={null}
      footer={
        archive && (
          <button type="button" className={s.btn} onClick={() => open(archive)}>
            <IconExternalLink size={20} />
            {t('mLineAlarmArchive')}
          </button>
        )
      }
    >
      {body()}
    </MobileScreen>
  )
}
