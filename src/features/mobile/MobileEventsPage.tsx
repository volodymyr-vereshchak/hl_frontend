import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigationType, useSearchParams } from 'react-router-dom'
import type { ArchiveRow } from '@/api/entities'
import { getArchiveColumns, resolveEditName, type ArchiveColumn } from '@/domain/archiveColumns'
import { getContractHour } from '@/domain/commercialDay'
import { gasDaysOfSpan, parseEventSpan, wholeDaysOfSpan, type EventSpan } from '@/domain/eventRange'
import { asChoice, monthPeriod } from '@/domain/gasPeriod'
import { DP_UNIT_DEFAULT, PRESSURE_UNIT_DEFAULT } from '@/domain/pressureUnits'
import { formatEditValue } from '@/domain/valueConverter'
import { useLastPeriod } from '@/features/overview/useOverviewData'
import { plural } from '@/lib/text'
import { useGasDay } from '@/lib/useGasDay'
import { useSlow } from '@/lib/useSlow'
import { useLanguage } from '@/locales/LanguageContext'
import { hasCounters } from './columns'
import { clock, cx, dayMonth, fullDay, hourText, nf, rangeLabel } from './format'
import { MobileScreen } from './MobileScreen'
import { eventPageMemory } from './mobileStore'
import { archivePath, useMobileNav, type EventType } from './nav'
import { ConnectionBanner, EmptyState, FailureState, ScreenSkeleton } from './parts'
import { screenState } from './screenState'
import { RowPager } from './Pager'
import { useArchiveLine } from './useArchiveLine'
import { EVENT_PAGE_SIZES, useEventPage, useEventPageSize } from './useEventPage'
import s from './mobile.module.css'

/** A cell of an event, written as the desktop table writes it. */
function eventText(row: ArchiveRow, key: string, type: EventType): string {
  const raw = row[key]
  if (key === 'edit_name') return resolveEditName(String(raw ?? ''), row.old_value, row.new_value)
  if (key === 'sys_name') return String(raw ?? '—')
  return type === 'edit' ? formatEditValue(raw == null ? null : Number(raw)) : nf(raw)
}

/** What the list covers, and the hours that means. */
function spanText(span: EventSpan): { title: string; hours: string } {
  const { from, to } = span
  const days = wholeDaysOfSpan(span)
  if (days) {
    const start = clock(getContractHour())
    return { title: rangeLabel(days, 'end'), hours: `${start}–${start}` }
  }
  const moment = (key: string) => `${fullDay(key)} ${hourText(key)}`
  return {
    title: from === to ? moment(from) : `${moment(from)} – ${moment(to)}`,
    hours: `${hourText(from)}–${clock(Number(to.slice(11, 13)) + 1)}`,
  }
}

/** Memoised: a list may hold thousands, and the page renders with every menu and new hour. */
const EventRow = memo(function EventRow({
  row,
  type,
  nameKey,
  values,
}: {
  row: ArchiveRow
  type: EventType
  nameKey: string
  values: ArchiveColumn[]
}) {
  const stamp = String(row.period).replace(' ', 'T')
  return (
    <li className={s.event}>
      <span className={cx(s.num, s.xs, s.dim)}>
        {dayMonth(stamp)} <b className={s.eventTime}>{stamp.slice(11, 19)}</b>
      </span>
      <span className={s.eventName}>{eventText(row, nameKey, type)}</span>
      {values.map((c) => (
        <span key={c.key} className={s.eventValue}>
          <span className={cx(s.xs, s.dim)}>{c.label}</span>
          <span className={cx(s.num, s.bold)}>{eventText(row, c.key, type)}</span>
        </span>
      ))}
    </li>
  )
})

/** One page of the list, newest first. */
const EventList = memo(function EventList({
  rows,
  type,
  name,
  loading,
}: {
  rows: ArchiveRow[]
  type: EventType
  name: string
  /** These are the rows of the page before. */
  loading: boolean
}) {
  const { t } = useLanguage()
  // Taken apart inside the memo: a new array would draw every row again.
  const { nameKey, values } = useMemo(() => {
    const [, nameColumn, ...rest] = getArchiveColumns({
      archiveType: type,
      pressureUnit: PRESSURE_UNIT_DEFAULT,
      dpUnit: DP_UNIT_DEFAULT,
      t,
    })
    return { nameKey: nameColumn.key, values: rest }
  }, [type, t])
  return (
    <ul
      className={cx(s.table, s.events, loading && s.eventsLoading)}
      aria-label={name}
      aria-busy={loading}
    >
      {rows.map((row, i) => (
        <EventRow key={row.id ?? `#${i}`} row={row} type={type} nameKey={nameKey} values={values} />
      ))}
    </ul>
  )
})

/** The page of a list, held as its first row, so that another page size keeps the place. */
function useOpenPage(address: string, size: number) {
  // Back opens the page that was left; a list opened anew starts from the newest.
  const returned = useNavigationType() === 'POP'
  const [first, setFirst] = useState(() => (returned && eventPageMemory.get(address)) || 0)
  useEffect(() => void eventPageMemory.set(address, first), [address, first])
  const page = Math.floor(first / size)
  return [page, (next: number) => setFirst(next * size)] as const
}

/** The alarms or the changes behind a counter: of a record, or of a whole period. */
export function MobileEventsPage({ type }: { type: EventType }) {
  const { pathname, search } = useLocation()
  const address = pathname + search
  return <EventsScreen key={address} type={type} address={address} />
}

/**
 * Asks for exactly the span the counter was counted over, so the list is as
 * long as the number that was tapped.
 */
function EventsScreen({ type, address }: { type: EventType; address: string }) {
  const { t } = useLanguage()
  const qc = useQueryClient()
  const { trail, putUnder, replace } = useMobileNav()
  const [params] = useSearchParams()
  const today = useGasDay()
  const heartbeat = useLastPeriod()
  const { id: lineId, meta, tree } = useArchiveLine(params.get('line'))
  const span = useMemo(() => parseEventSpan(params), [params])
  const counted = !!meta && hasCounters(meta)

  const [size, setSize] = useEventPageSize()
  const [page, setPage] = useOpenPage(address, size)
  // Other kinds of lines have ids of their own, which here would be someone else's.
  const query = useEventPage({ type, lineId, span, size, page, enabled: counted })
  // The rows of the page before do not stand in for one that is not being loaded.
  const waiting = query.isPlaceholderData
  const data = waiting && query.fetchStatus === 'paused' ? undefined : query.data
  /** The last answer about this list: a page that fails still has its pager. */
  const last = useRef({ total: 0, at: 0 })
  if (data && !waiting) last.current = { total: data.total, at: query.dataUpdatedAt }
  const total = data?.total ?? last.current.total

  // Fewer pages than there were: the last of them.
  const lastPage = Math.max(0, Math.ceil(total / size) - 1)
  const beyond = !!data && !waiting && page > lastPage
  useEffect(() => {
    if (beyond) setPage(lastPage)
  })

  // Opened by a link: the archive with this span goes underneath, for Back.
  const kind = span?.kind ?? 'daily'
  // The line asked for, known yet or not: without it the archive would open the
  // line seen last, and pass its data for this one's.
  const asked = params.get('line')
  const underLine = asked && /^\d+$/.test(asked) ? Number(asked) : lineId
  let under = archivePath(kind, underLine, null)
  if (span) {
    const days = gasDaysOfSpan(span)
    const period = kind === 'daily' && days.from === days.to ? monthPeriod(days.to, today) : days
    if (days.to <= today) under = archivePath(kind, underLine, asChoice(period, kind, today))
  }
  // The archive offers the choice of a line, and has a period for any address.
  const lost = !span || (!meta && !!tree.data)
  const alone = !trail.length && !lost && lineId != null
  useEffect(() => {
    if (alone) putUnder(kind, under)
  }, [alone, putUnder, kind, under])
  // With its trail, and with an open sheet closed first: both are entries of the
  // history that Back and a logout have to know of.
  useEffect(() => {
    if (lost) replace(under)
  }, [lost, replace, under])

  const updatedAt = !meta ? tree.dataUpdatedAt : waiting ? last.current.at : query.dataUpdatedAt
  const main = { ...(meta ? { ...query, data } : tree), dataUpdatedAt: updatedAt }
  const state = screenState(main, heartbeat)
  const loading = state.body === 'loading' && (counted || !meta)
  const slow = useSlow(loading || (waiting && !!data))
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['hourly-last-period'] })
    if (!meta) void tree.refetch()
    // The other pages too, and the counts of the summary: they are one list.
    else if (counted) void qc.invalidateQueries({ queryKey: ['archive', 'events'] })
  }

  if (lost) return null

  const name = t(type === 'sys' ? 'alarmsCount' : 'changesCount')
  const { title, hours } = spanText(span)

  const list = () => {
    if (!data) return <FailureState state={state} note={t('mPeriodNotLoaded')} onRetry={refresh} />
    if (!total) return <EmptyState title={t(type === 'sys' ? 'mNoAlarms' : 'mNoChanges')} />
    if (!data.items.length) return <ScreenSkeleton rows={6} twoLine />
    return <EventList rows={data.items} type={type} name={name} loading={waiting} />
  }
  const body = () => {
    if (meta && !counted) return <EmptyState title={t('mNoEventArchive')} />
    if (loading && !total) return <ScreenSkeleton rows={6} twoLine />
    if (!data && !total) return list()
    const pager = { total, size, index: Math.min(page, lastPage) }
    return (
      <>
        <div className={s.card}>
          <div className={s.bold}>
            {name} · <span className={s.num}>{title}</span>
          </div>
          <div className={cx(s.xs, s.dim)}>
            <span className={s.num}>{hours}</span> · <span className={s.num}>{nf(total, 0)}</span>{' '}
            {plural(total, t('mRecords'))}
          </div>
        </div>
        <div data-archive-top />
        {total > EVENT_PAGE_SIZES[0] && (
          <RowPager
            {...pager}
            onIndex={setPage}
            onSize={(next) => {
              setPage(page)
              setSize(next)
            }}
          />
        )}
        {loading ? <ScreenSkeleton rows={6} twoLine /> : list()}
        {lastPage > 0 && !!data?.items.length && (
          <div className={s.pagerBottom}>
            <RowPager
              {...pager}
              onIndex={(next) => {
                setPage(next)
                // The next page is read from its top.
                document.querySelector('[data-archive-top]')?.scrollIntoView({ block: 'start' })
              }}
            />
          </div>
        )}
      </>
    )
  }

  return (
    <MobileScreen
      screen={trail[trail.length - 1]?.screen ?? kind}
      detail
      title={meta?.name ?? ''}
      sub={name}
      onRefresh={refresh}
      refreshing={main.fetchStatus === 'fetching'}
      banner={
        counted && (
          <ConnectionBanner state={state} slow={slow} updatedAt={updatedAt} onRetry={refresh} />
        )
      }
      ready={!!data}
      sheet={null}
    >
      {body()}
    </MobileScreen>
  )
}
