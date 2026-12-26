import { createContext, use, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useLocation, useNavigate, type Location } from 'react-router-dom'
import type { PeriodChoice, PeriodKind } from '@/domain/gasPeriod'

/** The screens of the bottom bar. */
export type TabName = 'overview' | PeriodKind
export type ScreenName =
  | TabName
  | 'events'
  | 'alarms'
  | 'alarmCases'
  | 'alarmSettings'
  | 'alarmLines'
  | 'alarmSetup'
/** Alarms and changes: lists reached from a record, with no tab of their own. */
export type EventType = 'sys' | 'edit'

/** What a bottom sheet shows. Kept in the history entry, so it is plain data. */
export type SheetState =
  | { k: 'menu' }
  | { k: 'branch'; from?: 'picker' }
  | { k: 'picker' }
  | { k: 'line'; id: number }
  | { k: 'period' }
  | { k: 'summary' }
  | { k: 'column' }
  | { k: 'unit' }
  /** `index` is the row's place in the archive: one hour may be stored twice. */
  | { k: 'row'; period: string; index: number }
  /** The chart on the whole screen; `auto` when the phone was turned for it. */
  | { k: 'chart'; auto?: boolean }

const SCREENS: Record<string, ScreenName> = {
  '/m/archive/daily': 'daily',
  '/m/archive/hourly': 'hourly',
  '/m/archive/sys': 'events',
  '/m/archive/edit': 'events',
  '/m/alarms': 'alarms',
  '/m/alarms/line': 'alarmCases',
  '/m/alarms/settings': 'alarmSettings',
  '/m/alarms/settings/lines': 'alarmLines',
  '/m/alarms/settings/setup': 'alarmSetup',
}
/** Which screen an address belongs to. */
const screenOf = (path: string): ScreenName =>
  SCREENS[path.split('?')[0].replace(/\/+$/, '')] ?? 'overview'

/** In place of a record: the sheet that led on was the summary of the period. */
export const SUMMARY = 'summary'

/** A screen underneath the current one. */
export interface TrailItem {
  screen: ScreenName
  /**
   * The record ('YYYY-MM-DD' or 'YYYY-MM-DDTHH') whose open sheet led here, or
   * `SUMMARY`. The sheet is still open there, as a history entry on top of the
   * screen's own.
   */
  at?: string
}

interface NavState {
  /** The screens underneath this one in the history, the nearest last. */
  trail?: TrailItem[]
  sheet?: SheetState
}

interface NavValue {
  trail: TrailItem[]
  sheet: SheetState | undefined
  /** Opens a sheet, or swaps the open one. */
  openSheet: (sheet: SheetState) => void
  closeSheet: () => void
  /** Moves to another screen, or changes this one's address, in place. */
  replace: (to: string) => void
  /** Opens a screen on top of `from`: Back returns to it. */
  openFrom: (from: ScreenName, to: string) => void
  /**
   * Goes to a screen that can be reached from several places, the menu among
   * them: back to it if it is already underneath, on top of this one if not.
   * It is found as it was left, unless the address is `exact`.
   */
  visit: (to: string, exact?: boolean) => void
  /**
   * Opens a screen on top of the open sheet of record `at`: Back returns to the
   * sheet, and closing that leaves the screen underneath it.
   */
  drill: (from: ScreenName, at: string, to: string) => void
  /**
   * For a screen opened by its address alone: puts `to` underneath it, so that
   * Back has where to go.
   */
  putUnder: (screen: ScreenName, to: string) => void
  goBack: () => void
  /**
   * Returns to a screen of the trail. `then` may name an address to show there
   * instead of the one it was left with.
   */
  goBackTo: (target: ScreenName, then?: (landed: Location) => string | null) => void
}

const NO_TRAIL: TrailItem[] = []

const NavContext = createContext<NavValue | null>(null)

/**
 * Navigation of the phone interface.
 *
 * An open sheet is a history entry of its own, with the same address and the
 * sheet in its state. That is what makes the system Back button close the
 * sheet first, with no listeners and nothing to keep in step.
 */
export function MobileNavProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const location = useLocation()
  const state = (location.state ?? {}) as NavState

  // The callbacks read the latest location through a ref and so never change:
  // the archive list is memoised on them.
  const latest = useRef({ location, state })
  latest.current = { location, state }
  /** Set between asking the browser to step back and the step happening. */
  const leaving = useRef(false)
  const after = useRef<(() => void) | null>(null)

  useEffect(() => {
    leaving.current = false
    const run = after.current
    after.current = null
    run?.()
  }, [location.key])

  const stepBack = useCallback(
    (then?: () => void, steps = 1) => {
      // A second tap must not step back twice and leave the screen.
      if (leaving.current) return
      leaving.current = true
      after.current = then ?? null
      navigate(-steps)
      // Nowhere to step back to (a copied tab): do not stay locked.
      setTimeout(() => (leaving.current = false), 500)
    },
    [navigate],
  )

  const openSheet = useCallback(
    (sheet: SheetState) => {
      const { location: loc, state: cur } = latest.current
      navigate(`${loc.pathname}${loc.search}`, {
        state: { ...cur, sheet },
        replace: !!cur.sheet,
      })
    },
    [navigate],
  )

  const closeSheet = useCallback(() => {
    if (latest.current.state.sheet) stepBack()
  }, [stepBack])

  const replace = useCallback(
    (to: string) => {
      const { trail } = latest.current.state
      const go = () => navigate(to, { replace: true, state: trail ? { trail } : null })
      // The sheet's entry has to go first, or the old address would stay
      // underneath and Back would land on it.
      if (latest.current.state.sheet) stepBack(go)
      else go()
    },
    [navigate, stepBack],
  )

  const openFrom = useCallback(
    (from: ScreenName, to: string) => {
      // A second tap must not open the screen twice.
      if (leaving.current) return
      leaving.current = true
      // From a sheet, the new screen takes the sheet's entry over.
      const { trail = NO_TRAIL, sheet } = latest.current.state
      navigate(to, { replace: !!sheet, state: { trail: [...trail, { screen: from }] } })
    },
    [navigate],
  )

  const drill = useCallback(
    (from: ScreenName, at: string, to: string) => {
      // A second tap must not open the screen twice.
      if (leaving.current) return
      leaving.current = true
      const { trail = NO_TRAIL } = latest.current.state
      navigate(to, { state: { trail: [...trail, { screen: from, at }] } })
    },
    [navigate],
  )

  const putUnder = useCallback(
    (screen: ScreenName, to: string) => {
      const { location: loc, state: cur } = latest.current
      if (leaving.current || cur.trail) return
      leaving.current = true
      after.current = () => {
        // The screen put underneath is not to be left before this one is back.
        leaving.current = true
        navigate(`${loc.pathname}${loc.search}`, { state: { ...cur, trail: [{ screen }] } })
      }
      navigate(to, { replace: true })
    },
    [navigate],
  )

  const goBack = useCallback(() => stepBack(), [stepBack])

  const goBackTo = useCallback(
    (target: ScreenName, then?: (landed: Location) => string | null) => {
      const { trail = NO_TRAIL, sheet } = latest.current.state
      // A screen left through a sheet takes two entries: its own and the sheet's.
      // The sheet open here is one more.
      const steps = trail
        .slice(trail.findLastIndex((x) => x.screen === target))
        .reduce((n, x) => n + (x.at ? 2 : 1), sheet ? 1 : 0)
      stepBack(() => {
        const to = then?.(latest.current.location)
        if (to) replace(to)
      }, steps)
    },
    [stepBack, replace],
  )

  const visit = useCallback(
    (to: string, exact = false) => {
      const { location: loc, state: cur } = latest.current
      const here = screenOf(loc.pathname)
      const target = screenOf(to)
      if (target === here) {
        if (exact) replace(to)
        else closeSheet()
      }
      else if (cur.trail?.some((x) => x.screen === target))
        goBackTo(target, exact ? () => to : undefined)
      else openFrom(here, to)
    },
    [closeSheet, replace, goBackTo, openFrom],
  )

  const { trail = NO_TRAIL, sheet } = state
  const value = useMemo(
    () => ({
      trail,
      sheet,
      openSheet,
      closeSheet,
      replace,
      openFrom,
      visit,
      drill,
      putUnder,
      goBack,
      goBackTo,
    }),
    [trail, sheet, openSheet, closeSheet, replace, openFrom, visit, drill, putUnder, goBack, goBackTo],
  )
  return <NavContext value={value}>{children}</NavContext>
}

export function useMobileNav(): NavValue {
  const ctx = use(NavContext)
  if (!ctx) throw new Error('useMobileNav must be used within MobileNavProvider')
  return ctx
}

export function archivePath(
  kind: PeriodKind,
  lineId: number | null,
  period: PeriodChoice | null,
): string {
  const qs = new URLSearchParams()
  if (lineId != null) qs.set('line', String(lineId))
  if (period && 'preset' in period) qs.set('period', period.preset)
  else if (period) {
    qs.set('from', period.from)
    qs.set('to', period.to)
  }
  const query = qs.toString()
  return `/m/archive/${kind}${query ? `?${query}` : ''}`
}

/** The list of alarms (`sys`) or changes (`edit`) of one record of an archive, or of several. */
export function eventsPath(
  type: EventType,
  lineId: number | null,
  from: string,
  to = from,
): string {
  const qs = new URLSearchParams()
  if (lineId != null) qs.set('line', String(lineId))
  qs.set('from', from)
  qs.set('to', to)
  return `/m/archive/${type}?${qs}`
}
