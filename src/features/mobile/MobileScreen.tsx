import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import {
  IconCalendar,
  IconChevronDown,
  IconChevronLeft,
  IconClockHour4,
  IconGauge,
  IconMenu2,
  IconRefresh,
} from '@tabler/icons-react'
import {
  carriedChoice,
  gasDayOf,
  parseChoice,
  resolvePeriod,
  samePeriod,
  type PeriodChoice,
  type PeriodKind,
} from '@/domain/gasPeriod'
import { fill } from '@/lib/text'
import { useLanguage } from '@/locales/LanguageContext'
import { useSelectionStore } from '@/store/selectionStore'
import { cx, fullDay, hourText } from './format'
import { useMenuContent } from './MenuSheet'
import { scrollMemory, useMobileStore } from './mobileStore'
import { archivePath, SUMMARY, useMobileNav, type ScreenName, type TabName } from './nav'
import { Sheet, type SheetContent } from './parts'
import s from './mobile.module.css'

const TABS = [
  { name: 'overview', icon: IconGauge, labelKey: 'overview' },
  { name: 'daily', icon: IconCalendar, labelKey: 'daily' },
  { name: 'hourly', icon: IconClockHour4, labelKey: 'hourly' },
] as const

/**
 * The archive a tab opens: both archives share one period (see `carriedChoice`).
 * Reads what is remembered now. The result takes the period of the target for
 * when none is remembered: after a reload only its address still has it.
 */
function archiveTabPath(target: PeriodKind): (own?: PeriodChoice) => string {
  // From the other archive, or from the overview after it: the same rule.
  const { periods, lastPeriodKind } = useMobileStore.getState()
  const { lineId } = useSelectionStore.getState()
  return (own) => {
    const known = { ...periods, [target]: periods[target] ?? own ?? null }
    const choice = carriedChoice(target, known, lastPeriodKind, gasDayOf(new Date()))
    return archivePath(target, lineId, choice)
  }
}

interface Props {
  /** The tab the screen belongs to; a screen of no tab leaves all of them plain. */
  screen: ScreenName
  /** Reached only from a record of `screen`, never by its tab. */
  detail?: boolean
  title: string
  /** Absent where the title opens nothing. */
  onTitle?: () => void
  /** Second header line: how fresh the data is. */
  sub: ReactNode
  /** Absent where there is nothing to refresh. */
  onRefresh?: () => void
  refreshing?: boolean
  banner?: ReactNode
  /** The content has its final height, so a scroll position can be restored. */
  ready: boolean
  sheet: SheetContent | null
  /** Stays in place under the scrolling content. */
  footer?: ReactNode
  children: ReactNode
}

/** Header, scrolling content, bottom bar and the sheet of every phone screen. */
export function MobileScreen({
  screen,
  detail = false,
  title,
  onTitle,
  sub,
  onRefresh,
  refreshing,
  banner,
  ready,
  sheet,
  footer,
  children,
}: Props) {
  const { t } = useLanguage()
  const nav = useMobileNav()
  const menu = useMenuContent()
  const mainRef = useRef<HTMLElement>(null)

  // A new line or period starts at the top; Back returns to where it was.
  // Opening a sheet changes neither, so it leaves the scroll alone.
  const { pathname, search } = useLocation()
  const navType = useNavigationType()
  const address = pathname + search
  const placed = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!ready || !mainRef.current || placed.current === address) return
    placed.current = address
    mainRef.current.scrollTop = navType === 'POP' ? (scrollMemory.get(address) ?? 0) : 0
  }, [address, ready, navType])

  const openTab = (target: TabName) => {
    if (target === screen && !detail) {
      mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    // A second copy of a screen already underneath would make Back look dead.
    if (nav.trail.some((x) => x.screen === target)) {
      const today = gasDayOf(new Date())
      // Before stepping back: the screen landed on writes down its own period.
      const path = target === 'overview' ? null : archiveTabPath(target)
      nav.goBackTo(target, (landed) => {
        if (target === 'overview' || !path) return null
        // It was left as it was, unless another line has been picked since, or
        // the other archive hands over another period.
        const left = new URLSearchParams(landed.search)
        const to = path(parseChoice(left, target, today))
        const wanted = new URLSearchParams(to.split('?')[1])
        const dates = (q: URLSearchParams) =>
          resolvePeriod(parseChoice(q, target, today), target, today)
        return left.get('line') === wanted.get('line') && samePeriod(dates(left), dates(wanted))
          ? null
          : to
      })
      return
    }
    nav.replace(target === 'overview' ? '/m/overview' : archiveTabPath(target)())
  }

  // Where Back leads, for the screens opened from a record or by their address.
  // Not on the overview: its tab keeps the trail of the screen it was tapped on.
  const under = screen === 'overview' ? undefined : nav.trail[nav.trail.length - 1]
  const backTo =
    under?.at === SUMMARY
      ? t('mSummaryGen')
      : under?.at
        ? fullDay(under.at) + (under.at.length > 10 ? ` ${hourText(under.at)}` : '')
        : detail && under
          ? t(
              under.screen === 'alarmCases'
                ? 'mAlarmCasesGen'
                : under.screen === 'hourly'
                  ? 'mHourlyArchiveGen'
                  : 'mDailyArchiveGen',
            )
          : null

  return (
    <div className={s.shell}>
      <header className={s.header}>
        {under && !backTo && (
          <button
            type="button"
            className={cx(s.iconBtn, s.back)}
            onClick={nav.goBack}
            aria-label={t('back')}
          >
            <IconChevronLeft size={20} />
          </button>
        )}
        {onTitle ? (
          <button type="button" className={s.title} onClick={onTitle}>
            <span className={cx(s.titleText, title.length > 26 && s.titleLong)}>
              <span className={s.clamp2}>{title}</span>
              <IconChevronDown size={20} />
            </span>
            <span className={s.sub}>{sub}</span>
          </button>
        ) : (
          <div className={s.title}>
            <span className={cx(s.titleText, title.length > 26 && s.titleLong)}>
              <span className={s.clamp2}>{title}</span>
            </span>
            <span className={s.sub}>{sub}</span>
          </div>
        )}
        {onRefresh && (
          <button
            type="button"
            className={cx(s.iconBtn, refreshing && s.spin)}
            onClick={onRefresh}
            aria-label={t('refresh')}
          >
            <IconRefresh size={20} />
          </button>
        )}
      </header>

      {backTo && (
        <button type="button" className={s.backBar} onClick={nav.goBack}>
          <IconChevronLeft size={20} />
          {fill(t('mBackTo'), { place: backTo })}
        </button>
      )}

      {banner}

      <main
        ref={mainRef}
        className={s.main}
        onScroll={(e) => {
          if (placed.current === address) scrollMemory.set(address, e.currentTarget.scrollTop)
        }}
      >
        {children}
      </main>

      {footer && <div className={s.screenFoot}>{footer}</div>}

      <nav className={s.nav}>
        {TABS.map(({ name, icon: Icon, labelKey }) => (
          <button
            key={name}
            type="button"
            className={cx(s.navBtn, name === screen && s.navOn)}
            aria-current={name === screen ? 'page' : undefined}
            onClick={() => openTab(name)}
          >
            <Icon size={20} />
            {t(labelKey)}
          </button>
        ))}
        <button type="button" className={s.navBtn} onClick={() => nav.openSheet({ k: 'menu' })}>
          <IconMenu2 size={20} />
          {t('mMenu')}
        </button>
      </nav>

      <Sheet content={nav.sheet?.k === 'menu' ? menu : sheet} />
    </div>
  )
}
