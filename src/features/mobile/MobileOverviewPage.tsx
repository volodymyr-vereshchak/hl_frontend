import { useMemo } from 'react'
import { Collapse } from '@mantine/core'
import { useLocalStorage } from '@mantine/hooks'
import { useQueryClient } from '@tanstack/react-query'
import {
  IconAlertTriangle,
  IconChevronRight,
  IconDatabaseOff,
  IconSearch,
  IconX,
} from '@tabler/icons-react'
import { fmtLag, isStaleLag, lineLagMs } from '@/domain/lineLag'
import {
  OverviewEmptyError,
  useLastPeriod,
  useOverviewData,
  type OverviewData,
  type LumgGroup,
} from '@/features/overview/useOverviewData'
import { useEnsureValidBranch } from '@/features/reports/useBranchLines'
import { fmtDateTime } from '@/lib/lastDataTime'
import { fill, plural } from '@/lib/text'
import { TOPOLOGY_KEYS } from '@/lib/topologyKeys'
import { useSlow } from '@/lib/useSlow'
import { useLanguage } from '@/locales/LanguageContext'
import { useSelectionStore } from '@/store/selectionStore'
import { cx, nf, volumeText } from './format'
import { useLineContent, type OverviewLine } from './LineSheet'
import { SearchField, useBranchContent } from './LinePicker'
import { MobileScreen } from './MobileScreen'
import { useMobileStore, type LineFilter } from './mobileStore'
import { useMobileNav } from './nav'
import {
  ChangeText,
  ConnectionBanner,
  EmptyState,
  FailureState,
  ScreenSkeleton,
  StateMessage,
} from './parts'
import { screenState } from './screenState'
import s from './mobile.module.css'

/** Everything the rows and the line sheet show, line by line. */
function overviewLines(data: OverviewData): Map<number, OverviewLine> {
  const flows = new Map(data.flowComparisons.map((f) => [f.lineId, f]))
  const volumes = new Map(data.volumeComparisons.map((v) => [v.lineId, v]))
  const out = new Map<number, OverviewLine>()
  for (const group of data.lumgGroups) {
    for (const id of group.lineIds) {
      const pressure = data.pressures[id]
      out.set(id, {
        id,
        name: data.lineNames[id] ?? String(id),
        lumgName: group.lumgName,
        meta: data.lineMeta[id],
        pressure,
        flow: flows.get(id),
        volume: volumes.get(id),
        lagMs: lineLagMs(data.currentPeriod.end, pressure?.timestamp),
      })
    }
  }
  return out
}

const isStale = (l: OverviewLine) => isStaleLag(l.lagMs)
const passes = (l: OverviewLine, filter: LineFilter) =>
  filter === 'all' || (filter === 'stale' ? isStale(l) : !l.pressure)

function LineRow({ line, onOpen }: { line: OverviewLine; onOpen: (id: number) => void }) {
  const { t } = useLanguage()
  const { pressure, flow, volume } = line
  if (!pressure) {
    return (
      <button type="button" className={cx(s.line, s.hatched)} onClick={() => onOpen(line.id)}>
        <div className={s.lineName}>
          <span className={s.clamp2}>{line.name}</span>
          <span className={s.tag}>
            <IconDatabaseOff size={12} />
            {t('mNoDataTag')}
          </span>
        </div>
        <div className={cx(s.xs, s.dim)} style={{ marginTop: 4 }}>
          {t('mNoRecords3d')}
        </div>
      </button>
    )
  }
  const stale = isStale(line)
  return (
    <button
      type="button"
      className={cx(s.line, stale && s.stale)}
      onClick={() => onOpen(line.id)}
    >
      <div className={s.lineName}>
        <span className={s.clamp2}>{line.name}</span>
        {stale && (
          <span className={cx(s.tag, s.tagRed)}>
            <IconAlertTriangle size={12} />
            {fill(t('mStaleTag'), { lag: fmtLag(line.lagMs, t) })}
          </span>
        )}
      </div>
      <div className={s.values}>
        <span className={s.num}>{nf(pressure.pressure)}</span>
        <span className={s.num}>{volumeText(flow?.lastHour)}</span>
        <span className={s.num}>{volumeText(volume?.current24h)}</span>
        <small>{pressure.pressureUnit}</small>
        <small>{flow ? <ChangeText value={flow} previous={flow.previousHour} /> : '—'}</small>
        <small>{volume ? <ChangeText value={volume} previous={volume.previous24h} /> : '—'}</small>
      </div>
    </button>
  )
}

function Group({
  group,
  all,
  shown,
  flat,
  open,
  onToggle,
  onOpenLine,
}: {
  group: LumgGroup
  all: OverviewLine[]
  shown: OverviewLine[]
  /** A filter or a search is on: the group is forced open and counts matches. */
  flat: boolean
  open: boolean
  onToggle: () => void
  onOpenLine: (id: number) => void
}) {
  const { t } = useLanguage()
  const stale = all.filter(isStale).length
  const empty = all.filter((l) => !l.pressure).length
  return (
    <section className={s.group}>
      <button
        type="button"
        className={s.groupHead}
        onClick={onToggle}
        aria-expanded={open}
        disabled={flat}
      >
        <IconChevronRight size={14} className={cx(s.chevron, open && s.chevronOpen)} />
        <span>{group.lumgName}</span>
        <span className={s.groupCount}>
          {stale > 0 && (
            <span className={cx(s.tag, s.tagRed)} aria-label={`${t('mStale')}: ${stale}`}>
              <IconAlertTriangle size={12} />
              {stale}
            </span>
          )}
          {empty > 0 && (
            <span className={s.tag} aria-label={`${t('mNoData')}: ${empty}`}>
              <IconDatabaseOff size={12} />
              {empty}
            </span>
          )}
          {flat
            ? fill(t('mOutOf'), { n: shown.length, total: all.length })
            : `${all.length} ${plural(all.length, t('mLines'))}`}
        </span>
      </button>
      <Collapse expanded={open}>
        {shown.map((l) => (
          <LineRow key={l.id} line={l} onOpen={onOpenLine} />
        ))}
      </Collapse>
    </section>
  )
}

function OverviewContent({
  data,
  lines,
}: {
  data: OverviewData
  lines: Map<number, OverviewLine>
}) {
  const { t } = useLanguage()
  const { openSheet } = useMobileNav()
  const { filter, setFilter, query, setQuery } = useMobileStore()
  const [collapsed, setCollapsed] = useLocalStorage<Record<number, boolean>>({
    sync: false,
    key: 'hlv-overview-collapsed-lumgs',
    defaultValue: {},
    getInitialValueInEffect: false,
  })
  const q = (query ?? '').trim().toLowerCase()
  const flat = filter !== 'all' || q !== ''
  const count = (f: LineFilter) => [...lines.values()].filter((l) => passes(l, f)).length

  const groups = data.lumgGroups
    .map((group) => {
      const all = group.lineIds.map((id) => lines.get(id)!)
      const shown = all.filter((l) => passes(l, filter) && (!q || l.name.toLowerCase().includes(q)))
      // Otherwise the order never changes, so a line is always in its place.
      if (filter === 'stale') shown.sort((a, b) => b.lagMs - a.lagMs)
      return { group, all, shown }
    })
    .filter((g) => g.shown.length > 0)

  const chips: { f: LineFilter; label: string; icon?: React.ReactNode }[] = [
    { f: 'all', label: t('selectAll') },
    { f: 'stale', label: t('mStale'), icon: <IconAlertTriangle size={14} /> },
    { f: 'none', label: t('mNoData'), icon: <IconDatabaseOff size={14} /> },
  ]
  const vc = data.volumeComparison

  return (
    <>
      <div className={s.hero}>
        <div className={s.cap}>{t('total24hVolume')}</div>
        <div className={cx(s.cap, s.heroRight)}>{t('activeLines')}</div>
        <div className={s.big}>
          {nf(data.totalVolume24h, 0)} <span className={cx(s.unit, s.sm)}>{t('volumeUnit')}</span>
        </div>
        <div
          className={cx(s.heroRight, s.num, s.bold)}
          style={{ fontSize: 19, alignSelf: 'end' }}
        >
          {data.activeLines} / {data.totalLines}
        </div>
        <div className={cx(s.heroFull, s.dim)}>
          <ChangeText value={vc} previous={vc.previous} absolute />
          <span>{t('comparedToPrevious')}</span>
        </div>
      </div>

      <div className={s.tools}>
        <div className={s.chips}>
          {query !== null ? (
            <>
              <SearchField value={query} onChange={setQuery} autoFocus={query === ''} />
              <button
                type="button"
                className={s.iconBtn}
                onClick={() => setQuery(null)}
                aria-label={t('mCloseSearch')}
              >
                <IconX size={20} />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={cx(s.iconBtn, s.square)}
                onClick={() => setQuery('')}
                aria-label={t('searchLine')}
              >
                <IconSearch size={20} />
              </button>
              {chips.map(({ f, label, icon }) => {
                const n = count(f)
                return (
                  <button
                    key={f}
                    type="button"
                    className={cx(
                      s.chip,
                      filter === f && s.chipOn,
                      f === 'stale' && n > 0 && s.chipBad,
                    )}
                    aria-pressed={filter === f}
                    onClick={() => setFilter(f)}
                  >
                    <span>
                      {icon}
                      {label} <span className={s.num}>{n}</span>
                    </span>
                  </button>
                )
              })}
            </>
          )}
        </div>
        <div className={s.cols}>
          <span>{t('pressure')}</span>
          <span>
            {t('lastHourShort')}, <span className={s.unit}>{t('flowUnit')}</span>
          </span>
          <span>
            {t('m24h')}, {t('volumeUnit')}
          </span>
        </div>
      </div>

      {groups.map(({ group, all, shown }) => (
        <Group
          key={group.lumgId}
          group={group}
          all={all}
          shown={shown}
          flat={flat}
          open={flat || !collapsed[group.lumgId]}
          onToggle={() =>
            setCollapsed({ ...collapsed, [group.lumgId]: !collapsed[group.lumgId] })
          }
          onOpenLine={(id) => openSheet({ k: 'line', id })}
        />
      ))}
      {groups.length === 0 && (
        <StateMessage
          icon={<IconSearch size={40} stroke={1.5} />}
          title={t('nothingFound')}
          action={
            <button
              type="button"
              className={s.btn}
              onClick={() => {
                setFilter('all')
                setQuery(null)
              }}
            >
              {t('mShowAllLines')}
            </button>
          }
        >
          {q ? fill(t('mNothingForQuery'), { q: query!.trim() }) : t('mNothingInFilter')}
        </StateMessage>
      )}
    </>
  )
}

export function MobileOverviewPage() {
  const { t } = useLanguage()
  const qc = useQueryClient()
  const { sheet, openSheet, closeSheet } = useMobileNav()
  const branchId = useSelectionStore((st) => st.branchId)
  const { topology, ...overview } = useOverviewData(branchId)
  // Already polled by the overview hook.
  const heartbeat = useLastPeriod(false)
  useEnsureValidBranch(topology.data?.branches)

  const branches = topology.data?.branches ?? []
  // Until the branches are known, they are what the screen is waiting for.
  const main = topology.data ? overview : topology
  const state = screenState(main, heartbeat)
  const slow = useSlow(state.body === 'loading')
  // The answer is "nothing here", which is neither a failure nor old data.
  const emptyReason = overview.error instanceof OverviewEmptyError ? overview.error : null
  const noBranches = topology.data && branches.length === 0
  const data = overview.data

  const refresh = () => {
    // Awaited by nobody: the screen follows the queries themselves.
    void qc.invalidateQueries({ queryKey: ['hourly-last-period'] })
    // Whatever failed is asked again, the branch list included.
    if (!topology.data || topology.error)
      void qc.invalidateQueries({ queryKey: TOPOLOGY_KEYS.overview })
    void qc.invalidateQueries({ queryKey: ['overview', branchId] })
  }

  const lines = useMemo(() => (data ? overviewLines(data) : null), [data])
  const branchContent = useBranchContent(branches, closeSheet)
  const lineContent = useLineContent(
    sheet?.k === 'line' ? lines?.get(sheet.id) : undefined,
    data?.currentPeriod.end,
  )

  const body = () => {
    if (emptyReason || noBranches) {
      return (
        <EmptyState
          title={t(emptyReason?.reasonKey ?? 'noDataAvailable')}
          action={
            branches.length > 1 && (
              <button type="button" className={s.btn} onClick={() => openSheet({ k: 'branch' })}>
                {t('mOtherBranch')}
              </button>
            )
          }
        >
          {emptyReason?.reasonKey === 'noDataFor24h' && t('mNoBranchData')}
        </EmptyState>
      )
    }
    if (data && lines) return <OverviewContent data={data} lines={lines} />
    if (state.body === 'loading') return <ScreenSkeleton rows={7} twoLine />
    return <FailureState state={state} onRetry={refresh} />
  }

  return (
    <MobileScreen
      screen="overview"
      title={branches.find((b) => b.id === branchId)?.name ?? t('branch')}
      onTitle={() => openSheet({ k: 'branch' })}
      sub={
        data && !emptyReason ? (
          <>
            {t('lastUpdate')} <span className={s.num}>{fmtDateTime(data.currentPeriod.end)}</span>
          </>
        ) : (
          t(
            emptyReason || noBranches
              ? 'noDataAvailable'
              : state.body === 'loading'
                ? 'loading'
                : 'mNotLoaded',
          )
        )
      }
      onRefresh={refresh}
      refreshing={main.fetchStatus === 'fetching'}
      banner={
        !emptyReason && (
          <ConnectionBanner
            state={state}
            slow={slow}
            updatedAt={main.dataUpdatedAt}
            onRetry={refresh}
          />
        )
      }
      ready={!!data}
      sheet={sheet?.k === 'branch' ? branchContent : lineContent}
    >
      {body()}
    </MobileScreen>
  )
}
