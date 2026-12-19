import type { ReactNode } from 'react'
import {
  IconAlertTriangle,
  IconCalendar,
  IconClockHour4,
  IconDatabaseOff,
} from '@tabler/icons-react'
import { asChoice, defaultChoice, gasDayOf, type PeriodKind } from '@/domain/gasPeriod'
import { fmtLag, isStaleLag } from '@/domain/lineLag'
import { hasOutputPressure } from '@/domain/lineMeta'
import type {
  DpData,
  FlowComparison,
  LineVolumeComparison,
  PressureReading,
} from '@/domain/overviewCalculator'
import { fmtDateTime } from '@/lib/lastDataTime'
import { useLanguage } from '@/locales/LanguageContext'
import { useSelectionStore, type LineMeta } from '@/store/selectionStore'
import { cx, nf, volumeText } from './format'
import { archivePath, useMobileNav } from './nav'
import { ChangeText, type SheetContent } from './parts'
import s from './mobile.module.css'

export interface OverviewLine {
  id: number
  name: string
  lumgName: string
  meta: LineMeta
  /** Absent when the line has no records in the days the overview reads. */
  pressure?: PressureReading
  flow?: FlowComparison
  volume?: LineVolumeComparison
  lagMs: number
}

/** dP, or a meter's working flow, between its limits. */
function Band({ dp }: { dp: DpData }) {
  const { t } = useLanguage()
  const span = dp.maxDp - dp.minDp || 1
  const pos = (v: number) => Math.min(Math.max(((v - dp.minDp) / span) * 100, 0), 100)
  const now = pos(dp.currentDp)
  return (
    <div
      className={s.band}
      role="img"
      aria-label={`${t('currentValue')}: ${nf(dp.currentDp)} (${nf(dp.minDp, 1)}–${nf(dp.maxDp, 1)})`}
    >
      <i style={{ left: `${pos(dp.maxDp24h)}%`, background: 'var(--hlv-m-warn)' }} />
      <i style={{ left: `${now}%`, background: 'var(--hlv-m-accent)' }} />
      {/* Kept off the ends, where the caption would be cut. */}
      <b style={{ left: `${Math.min(90, Math.max(8, now))}%` }}>{t('mNow')}</b>
      <em style={{ left: 0 }}>{nf(dp.minDp, 0)}</em>
      <em style={{ right: 0 }}>{nf(dp.maxDp, 0)}</em>
    </div>
  )
}

function Value({
  label,
  value,
  unit,
  className,
  children,
}: {
  label: string
  value: string
  unit?: string
  className?: string
  children?: ReactNode
}) {
  return (
    <div className={s.kv}>
      <span>{label}</span>
      <span className={cx(s.num, className)}>
        {value} {unit && <span className={s.unit}>{unit}</span>}
      </span>
      {children}
    </div>
  )
}

function LineBody({ line, branchEnd }: { line: OverviewLine; branchEnd?: Date }) {
  const { t } = useLanguage()
  const { pressure, flow, volume, meta } = line
  const where = (
    <div className={cx(s.xs, s.dim)} style={{ marginBottom: 10 }}>
      {line.lumgName}
      {meta.kind === 'dpd' && ` · ${t('mDpd')}`}
    </div>
  )
  if (!pressure) {
    return (
      <>
        {where}
        <div className={cx(s.alert, s.alertRed)}>
          <IconDatabaseOff size={20} />
          <div>
            <div className={s.bold}>{t('mNoRecords3d')}</div>
            {t('mNoRecordsNote')}
          </div>
        </div>
      </>
    )
  }

  const stale = isStaleLag(line.lagMs)
  const dp = pressure.dpData?.hasDpData ? pressure.dpData : null
  const dpUnit = dp?.isMeter ? t('flowUnit') : pressure.dpUnit
  return (
    <>
      {where}
      {stale && (
        <div className={cx(s.alert, s.alertRed)}>
          <IconAlertTriangle size={20} />
          <div>
            <div className={s.bold}>
              {t('staleData')} — {t('staleBehindBy')} {fmtLag(line.lagMs, t)}
            </div>
            {t('mLineLastRecord')}:{' '}
            <span className={s.num}>{fmtDateTime(pressure.timestamp)}</span>
            {branchEnd && (
              <>
                <br />
                {t('mBranchData')}: <span className={s.num}>{fmtDateTime(branchEnd)}</span>
              </>
            )}
            <br />
            {t('mAsOfLastRecord')}
          </div>
        </div>
      )}

      {/* For a low-pressure orifice line the calculator returns P − dP. */}
      <Value
        label={t(hasOutputPressure(meta) ? 'outputPressure' : 'pressure')}
        value={nf(pressure.pressure)}
        unit={pressure.pressureUnit}
        className={s.lead}
      >
        <div className={s.kvNote}>
          <span>
            {t('mMin24h')} <span className={s.num}>{nf(pressure.minPressure24h)}</span>
          </span>
          <span>
            {t('maxValue24h')} <span className={s.num}>{nf(pressure.maxPressure24h)}</span>
          </span>
        </div>
      </Value>
      {flow && (
        <Value label={t('lastHour')} value={volumeText(flow.lastHour)} unit={t('flowUnit')}>
          <div className={s.kvNote}>
            <span>{t('mToPreviousHour')}</span>
            <ChangeText value={flow} previous={flow.previousHour} absolute />
          </div>
        </Value>
      )}
      {volume && (
        <Value label={t('current24h')} value={volumeText(volume.current24h)} unit={t('volumeUnit')}>
          <div className={s.kvNote}>
            <span>{t('mToPrevious24h')}</span>
            <ChangeText value={volume} previous={volume.previous24h} absolute />
          </div>
        </Value>
      )}
      {dp && (
        <Value
          label={t(dp.isMeter ? 'flowInWorkingConditions' : 'differentialPressure')}
          value={nf(dp.currentDp)}
          unit={dpUnit}
        >
          <div className={s.kvNote}>
            <span>{t('maxValue24h')}</span>
            <span>
              <span className={s.num}>{nf(dp.maxDp24h)}</span> {dpUnit}
            </span>
          </div>
          <div className={s.kvFull}>
            <Band dp={dp} />
          </div>
        </Value>
      )}
      {!stale && (
        <Value
          label={t('mLastRecord')}
          value={fmtDateTime(pressure.timestamp)}
          className={s.plain}
        />
      )}
    </>
  )
}

/** What a tap on an overview row opens: the rest of its numbers, and the archives. */
export function useLineContent(
  line: OverviewLine | undefined,
  branchEnd: Date | undefined,
): SheetContent | null {
  const { t } = useLanguage()
  const { openFrom } = useMobileNav()
  const selectLine = useSelectionStore((st) => st.selectLine)
  if (!line) return null

  const open = (kind: PeriodKind) => {
    selectLine(line.id, line.meta)
    const today = gasDayOf(new Date())
    // A lagging line opens on the gas day of its own last record; today's
    // would be empty.
    const last = line.pressure ? gasDayOf(line.pressure.timestamp) : today
    const day = last < today ? last : today
    const period =
      kind === 'hourly' ? asChoice({ from: day, to: day }, kind, today) : defaultChoice(kind)
    openFrom('overview', archivePath(kind, line.id, period))
  }

  return {
    title: line.name,
    body: <LineBody line={line} branchEnd={branchEnd} />,
    footer: (
      <>
        <button type="button" className={s.btn} onClick={() => open('daily')}>
          <IconCalendar size={20} />
          {t('daily')}
        </button>
        <button type="button" className={cx(s.btn, s.primary)} onClick={() => open('hourly')}>
          <IconClockHour4 size={20} />
          {t('hourly')}
        </button>
      </>
    ),
  }
}
