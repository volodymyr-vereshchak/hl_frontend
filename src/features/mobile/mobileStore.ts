import { create } from 'zustand'
import type { PeriodChoice, PeriodKind } from '@/domain/gasPeriod'
import { DEFAULT_PAGE_UNIT, type PageUnit } from '@/domain/periodPaging'

export type LineFilter = 'all' | 'stale' | 'none'

interface MobileState {
  /**
   * The period last opened in each archive. Not `selectionStore.dateRange`:
   * that is one range for both archives, so opening a day's hours would
   * overwrite the month the user came from.
   */
  periods: Record<PeriodKind, PeriodChoice | null>
  /** The archive whose period was set last: the one the other may take it from. */
  lastPeriodKind: PeriodKind | null
  setPeriod: (kind: PeriodKind, period: PeriodChoice) => void

  /** Overview filters live here so that Back finds them as they were. */
  filter: LineFilter
  setFilter: (filter: LineFilter) => void
  /** null = the search field is closed. */
  query: string | null
  setQuery: (query: string | null) => void

  /** Pressure unit picked for a ДПД line, for as long as that line is open. */
  unit: { lineId: number; unit: string } | null
  setUnit: (lineId: number, unit: string) => void

  /** Page size of each archive's list. */
  pageUnits: Record<PeriodKind, PageUnit>
  setPageUnit: (kind: PeriodKind, unit: PageUnit) => void
  /**
   * The page open in each archive, and what it is a page of: a page of another
   * line, period or size means nothing, and the list starts from the newest.
   * Held by its last gas day, as new data renumbers the pages; null is the
   * newest page, which follows the data.
   */
  pages: Record<PeriodKind, { scope: string; day: string | null } | null>
  setPage: (kind: PeriodKind, scope: string, day: string | null) => void

  /**
   * Gas days folded or unfolded by hand in the list of hours, and the list they
   * belong to: Back must find the list as long as it was, to scroll it there.
   */
  openDays: { scope: string; days: Record<string, boolean> } | null
  setDayOpen: (scope: string, day: string, open: boolean) => void

  /** Alarm types folded or unfolded by hand in the summary, by 'period:type'. */
  alarmGroups: Record<string, boolean>
  setAlarmGroup: (key: string, open: boolean) => void
  resetAlarmGroups: () => void
}

/** Lives in memory only: a new launch starts from today again. */
export const useMobileStore = create<MobileState>()((set) => ({
  periods: { daily: null, hourly: null },
  lastPeriodKind: null,
  setPeriod: (kind, period) =>
    set((s) => ({ periods: { ...s.periods, [kind]: period }, lastPeriodKind: kind })),
  filter: 'all',
  setFilter: (filter) => set({ filter }),
  query: null,
  setQuery: (query) => set({ query }),
  unit: null,
  setUnit: (lineId, unit) => set({ unit: { lineId, unit } }),
  pageUnits: { ...DEFAULT_PAGE_UNIT },
  setPageUnit: (kind, unit) =>
    set((s) => ({
      pageUnits: { ...s.pageUnits, [kind]: unit },
      pages: { ...s.pages, [kind]: null },
    })),
  pages: { daily: null, hourly: null },
  setPage: (kind, scope, day) => set((s) => ({ pages: { ...s.pages, [kind]: { scope, day } } })),
  openDays: null,
  setDayOpen: (scope, day, open) =>
    set((s) => ({
      openDays: {
        scope,
        days: { ...(s.openDays?.scope === scope ? s.openDays.days : null), [day]: open },
      },
    })),
  alarmGroups: {},
  setAlarmGroup: (key, open) => set((s) => ({ alarmGroups: { ...s.alarmGroups, [key]: open } })),
  resetAlarmGroups: () => set({ alarmGroups: {} }),
}))

/** Scroll position per address, for Back. */
export const scrollMemory = new Map<string, number>()

/** The first row of the page open in a list of alarms or changes, per address, for the same Back. */
export const eventPageMemory = new Map<string, number>()

/** Forgets everything the previous user was looking at. */
export function resetMobileStore() {
  useMobileStore.setState(useMobileStore.getInitialState(), true)
  scrollMemory.clear()
  eventPageMemory.clear()
}
