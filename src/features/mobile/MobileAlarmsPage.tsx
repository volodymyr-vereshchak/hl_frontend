import { useEffect, useMemo, useRef } from 'react'
import { useNavigationType, useSearchParams } from 'react-router-dom'
import {
  IconAdjustments,
  IconAlertTriangle,
  IconChevronRight,
  IconCircleCheck,
  IconClockHour4,
  IconListCheck,
} from '@tabler/icons-react'
import type {
  AlarmLineRow,
  AlarmPeriod,
  AlarmScope,
  AlarmSummary,
  AlarmTypeRow,
} from '@/api/notify'
import { useLastPeriod } from '@/features/overview/useOverviewData'
import { androidApp, unseenAlarms, useAndroidApp } from '@/lib/androidApp'
import { fill, plural } from '@/lib/text'
import { useSlow } from '@/lib/useSlow'
import { useLanguage } from '@/locales/LanguageContext'
import { alarmName, dataTime, durationText, momentNear, spanText } from './alarmFormat'
import { Moment, NoEnd, StateTag, useUnder } from './alarmParts'
import { cx, nf } from './format'
import { labelsOf } from './lineNames'
import { MobileScreen } from './MobileScreen'
import { useMobileStore } from './mobileStore'
import { useMobileNav } from './nav'
import {
  ConnectionBanner,
  EmptyState,
  FailureState,
  ScreenSkeleton,
  Segmented,
  StateMessage,
} from './parts'
import { screenState } from './screenState'
import {
  alarmCasesPath,
  alarmsPath,
  alarmView,
  covers,
  useAlarmSummary,
  useCameHere,
  useHasSummary,
  useNotifySettings,
} from './useAlarms'
import s from './mobile.module.css'

const SETTINGS_PATH = '/m/alarms/settings'
const LINES_PATH = '/m/alarms/settings/lines'

function LineRow({
  row,
  name,
  data,
  onOpen,
}: {
  row: AlarmLineRow
  name: string
  data: AlarmSummary
  onOpen: () => void
}) {
  const { t } = useLanguage()
  const late = data.as_of && row.data_until < data.as_of
  return (
    <button type="button" className={cx(s.alarmLine, row.ongoing && s.alarmOngoing)} onClick={onOpen}>
      <span className={s.alarmName}>
        <span>{name}</span>
        <StateTag ongoing={row.ongoing} />
      </span>
      <span className={s.alarmNote}>
        <span>
          {data.scope === 'all' && `${row.branch_name} · `}
          {row.lumg_name}
        </span>
        {late && (
          <span className={cx(s.tag, s.tagAmber)}>
            <IconClockHour4 size={12} />
            {fill(t('mDataOnlyUntil'), { time: momentNear(row.data_until, data.as_of!) })}
          </span>
        )}
      </span>
      <span className={s.alarmValues}>
        <span className={s.num}>{nf(row.count, 0)}</span>
        <span>{durationText(row.total_s, t)}</span>
        <Moment stamp={row.first_start} edge={data.window_from} />
        {row.last_end ? <Moment stamp={row.last_end} edge={null} /> : <NoEnd />}
      </span>
    </button>
  )
}

function TypeGroup({
  alarm,
  names,
  data,
  open,
  onToggle,
}: {
  alarm: AlarmTypeRow
  names: Map<number, string>
  data: AlarmSummary
  open: boolean
  onToggle: () => void
}) {
  const { t, currentLanguage } = useLanguage()
  const { openFrom } = useMobileNav()
  const lines = alarm.lines.length
  return (
    <section className={s.group}>
      <button type="button" className={s.alarmHead} aria-expanded={open} onClick={onToggle}>
        <span className={s.alarmName}>
          <span className={s.alarmTitle}>
            <IconChevronRight size={16} className={cx(s.chevron, open && s.chevronOpen)} />
            {alarmName(alarm, currentLanguage)}
          </span>
          <StateTag ongoing={alarm.ongoing} />
        </span>
        <span className={s.alarmTotals}>
          {lines} {plural(lines, t('mLines'))} · {nf(alarm.count, 0)}{' '}
          {plural(alarm.count, t('mTimes'))}
          {alarm.total_s != null && ` · ${durationText(alarm.total_s, t)}`}
        </span>
      </button>
      {open &&
        alarm.lines.map((row) => (
          <LineRow
            key={row.line_id}
            row={row}
            name={names.get(row.line_id) ?? row.line_name}
            data={data}
            onOpen={() =>
              openFrom('alarms', alarmCasesPath(alarm.id, row.line_id, data.period, data.scope))
            }
          />
        ))}
    </section>
  )
}

/** The alarms by type and line. `openAll`: opened from a notification. */
function SummaryContent({ data, openAll }: { data: AlarmSummary; openAll: boolean }) {
  const { t } = useLanguage()
  const { alarmGroups, setAlarmGroup } = useMobileStore()
  const names = useMemo(() => labelsOf(data.alarms.flatMap((a) => a.lines)), [data.alarms])
  return (
    <>
      <div className={s.alarmCols}>
        <span>{t('mColTimes')}</span>
        <span>{t('mColTotalTime')}</span>
        <span>{t('mColStart')}</span>
        <span>{t('mColEnd')}</span>
      </div>
      {data.alarms.map((alarm) => {
        const key = `${data.period}:${alarm.id}`
        const open = alarmGroups[key] ?? (openAll || data.period === 'last' || alarm.ongoing)
        return (
          <TypeGroup
            key={alarm.id}
            alarm={alarm}
            names={names}
            data={data}
            open={open}
            onToggle={() => setAlarmGroup(key, !open)}
          />
        )
      })}
      <div className={s.alarmFootnote}>{t('mAlarmsNote')}</div>
    </>
  )
}

/** The answer is that there are none; `n` is the number of lines it is about. */
function NoAlarms({ data, onPeriod }: { data: AlarmSummary; onPeriod: (p: AlarmPeriod) => void }) {
  const { t } = useLanguage()
  const n = data.lines_total
  const mine = data.scope === 'mine'
  const where =
    mine && n === 1 ? t('mOnYourLine') : fill(plural(n, t(mine ? 'mOnYourLines' : 'mOnLines')), { n })
  const recent = data.period === 'last'
  const longer = recent ? '24h' : data.period === '24h' ? '3d' : null
  return (
    <EmptyState
      icon={<IconCircleCheck size={40} stroke={1.5} />}
      title={t('mAlarmsNone')}
      action={
        longer && (
          <button type="button" className={s.btn} onClick={() => onPeriod(longer)}>
            {t(longer === '24h' ? 'mShow24h' : 'mShow3d')}
          </button>
        )
      }
    >
      {fill(t(recent ? 'mAlarmsNoneNew' : 'mAlarmsNonePeriod'), { where })}{' '}
      {t('mUnfinishedNote')}
    </EmptyState>
  )
}

/** The summary of alarms: where a notification leads. */
export function MobileAlarmsPage() {
  const { t } = useLanguage()
  const [params] = useSearchParams()
  const { period, scope } = alarmView(params)
  const { replace, visit } = useMobileNav()
  const heartbeat = useLastPeriod()
  const query = useAlarmSummary(period, scope, true)
  const { data } = query
  useUnder('overview', '/m/overview')

  // Groups folded by hand are kept for Back only, not for the next visit.
  const returned = useNavigationType() === 'POP'
  const resetGroups = useMobileStore((st) => st.resetAlarmGroups)
  useEffect(() => {
    if (!returned) resetGroups()
    // On arrival only: another period is a navigation of the same screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Seen are the alarms this visit got from the server: not a cached answer,
  // not one that failed, and not one that came while nobody was looking.
  const { refetch } = query
  const came = useCameHere(`${period} ${scope}`, data?.no)
  useEffect(() => {
    if (!came || scope !== 'mine' || document.visibilityState !== 'visible') return
    const now = unseenAlarms()
    if (!now || !covers(period, now.period)) return
    if (data?.token === now.token) androidApp.alarmsSeen(now.token)
    // Announced after this answer was asked for: it may not have them.
    else void refetch()
    // Judged once per answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [came, data?.no])

  // New alarms while the summary is open: they appear in it.
  const unseen = useAndroidApp().state?.unseen ?? null
  const token = unseen?.token ?? null
  const lastToken = useRef(token)
  useEffect(() => {
    if (token === lastToken.current) return
    lastToken.current = token
    if (token && document.visibilityState === 'visible') void refetch()
  }, [token, refetch])

  // "None" is only true of alarms somebody follows, and the summary does not say.
  const none = !!data?.as_of && data.lines_total > 0 && !data.alarms.length
  const settings = useNotifySettings({ enabled: none, live: true })
  const followed = settings.data && (scope === 'mine' ? settings.data.alarm_ids : settings.data.alarms)
  const main = none && !settings.data ? settings : query

  const state = screenState(main, heartbeat)
  const slow = useSlow(state.body === 'loading')
  const hasSummary = useHasSummary()
  const refresh = () => {
    void query.refetch()
    if (none) void settings.refetch()
  }

  const show = (p: AlarmPeriod, v: AlarmScope) => replace(alarmsPath(p, v))
  const showUnseen = (p: AlarmPeriod) => {
    resetGroups()
    replace(`${alarmsPath(p, 'mine')}&open=all`)
  }
  const tools = (
    <div className={s.alarmTools}>
      {unseen && !covers(period, unseen.period) && (
        <button
          type="button"
          className={cx(s.btn, s.alarmUnseen)}
          onClick={() => showUnseen(unseen.period)}
        >
          <IconAlertTriangle size={16} />
          {t('mUnseenAlarms')}
        </button>
      )}
      <Segmented
        value={period}
        options={[
          { value: 'last', label: t('mPeriodLast') },
          { value: '24h', label: t('mPeriod24h') },
          { value: '3d', label: t('mPeriod3d') },
        ]}
        onChange={(p) => show(p, scope)}
      />
      <div className={s.alarmScope}>
        <Segmented
          value={scope}
          options={[
            { value: 'mine', label: t('mScopeMine') },
            { value: 'all', label: t('mScopeAll') },
          ]}
          onChange={(v) => show(period, v)}
        />
        <button type="button" className={s.alarmSetup} onClick={() => visit(SETTINGS_PATH)}>
          <IconAdjustments size={20} />
          {t('mSetUp')}
        </button>
      </div>
      {data?.as_of && <div className={s.alarmSpan}>{spanText(data, t)}</div>}
    </div>
  )

  const answer = (shown: AlarmSummary) => {
    if (!shown.lines_total) {
      if (scope === 'all') return <EmptyState title={t('noDataAvailable')} />
      return (
        <StateMessage
          icon={<IconListCheck size={40} stroke={1.5} />}
          title={t('mNoLinesChosen')}
          action={
            <>
              <button
                type="button"
                className={cx(s.btn, s.primary)}
                onClick={() => visit(LINES_PATH)}
              >
                {t('mPickLines')}
              </button>
              <button type="button" className={s.btn} onClick={() => show(period, 'all')}>
                {t('mShowAllAlarms')}
              </button>
            </>
          }
        >
          {t('mNoLinesChosenHint')}
        </StateMessage>
      )
    }
    if (!shown.as_of) return <EmptyState title={t('noDataAvailable')} />
    if (shown.alarms.length)
      return <SummaryContent data={shown} openAll={params.get('open') === 'all'} />
    if (followed?.length) return <NoAlarms data={shown} onPeriod={(p) => show(p, scope)} />
    return (
      <StateMessage
        icon={<IconListCheck size={40} stroke={1.5} />}
        title={t('mNoTypesChosen')}
        action={
          <button type="button" className={cx(s.btn, s.primary)} onClick={() => visit(SETTINGS_PATH)}>
            {t('mSetUp')}
          </button>
        }
      >
        {t('mTypesByAdmin')}
      </StateMessage>
    )
  }

  const body = () => {
    const failure = <FailureState state={state} onRetry={refresh} />
    if (state.body === 'offline' && !hasSummary) return failure
    if (state.body === 'offline' || state.body === 'error')
      return (
        <>
          {tools}
          {failure}
        </>
      )
    if (state.body === 'loading' || !data)
      return (
        <>
          {tools}
          <ScreenSkeleton rows={6} twoLine />
        </>
      )
    return (
      <>
        {data.alarms.length > 0 && (
          <div className={s.hero}>
            <div className={s.cap}>{t('mLinesWithAlarms')}</div>
            <div className={cx(s.cap, s.heroRight)}>{t('mLinesOngoing')}</div>
            <div className={s.big}>{nf(data.lines_with_alarms, 0)}</div>
            <div className={cx(s.big, s.alarmLive, data.lines_ongoing > 0 && s.danger)}>
              {data.lines_ongoing > 0 && <IconAlertTriangle size={20} />}
              {nf(data.lines_ongoing, 0)}
            </div>
          </div>
        )}
        {tools}
        {answer(data)}
      </>
    )
  }

  return (
    <MobileScreen
      screen="alarms"
      title={t('mAlarms')}
      sub={
        data?.as_of ? (
          <>
            {t('mDataAsOf')} <span className={s.num}>{dataTime(data.as_of)}</span>
          </>
        ) : (
          t(data ? 'noDataAvailable' : state.body === 'loading' ? 'loading' : 'mNotLoaded')
        )
      }
      onRefresh={refresh}
      refreshing={query.fetchStatus === 'fetching'}
      banner={
        <ConnectionBanner
          state={state}
          slow={slow}
          updatedAt={query.dataUpdatedAt}
          onRetry={refresh}
        />
      }
      ready={!!data}
      sheet={null}
    >
      {body()}
    </MobileScreen>
  )
}
