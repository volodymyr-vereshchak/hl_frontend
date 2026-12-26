import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useLastPeriod } from '@/features/overview/useOverviewData'
import { rememberDataTime } from '@/lib/lastDataTime'
import { MobileAlarmCasesPage } from './MobileAlarmCasesPage'
import { MobileAlarmLinesPage } from './MobileAlarmLinesPage'
import { MobileAlarmSettingsPage } from './MobileAlarmSettingsPage'
import { MobileAlarmSetupPage } from './MobileAlarmSetupPage'
import { MobileAlarmsPage } from './MobileAlarmsPage'
import { MobileArchivePage } from './MobileArchivePage'
import { MobileEventsPage } from './MobileEventsPage'
import { MobileNavProvider } from './nav'
import { MobileOverviewPage } from './MobileOverviewPage'

/**
 * Refreshes the archives when a new hour lands in the database; the overview
 * hook does the same for itself. Without it the hour would be expected, since
 * the newest period is known, and reported as missing.
 */
function useFreshArchives() {
  const qc = useQueryClient()
  const { data } = useLastPeriod(false)
  const ts = data?.getTime() ?? null
  const seen = useRef<number | null>(null)
  useEffect(() => {
    if (ts == null) return
    rememberDataTime(new Date(ts))
    if (seen.current !== null && seen.current !== ts) {
      void qc.invalidateQueries({ queryKey: ['archive'] })
    }
    seen.current = ts
  }, [ts, qc])
}

/** The phone interface, everything under /m. */
export function MobileApp() {
  useFreshArchives()
  return (
    <MobileNavProvider>
      <Routes>
        <Route path="overview" element={<MobileOverviewPage />} />
        <Route path="archive/daily" element={<MobileArchivePage key="daily" kind="daily" />} />
        <Route path="archive/hourly" element={<MobileArchivePage key="hourly" kind="hourly" />} />
        <Route path="archive/sys" element={<MobileEventsPage key="sys" type="sys" />} />
        <Route path="archive/edit" element={<MobileEventsPage key="edit" type="edit" />} />
        <Route path="alarms" element={<MobileAlarmsPage />} />
        <Route path="alarms/line" element={<MobileAlarmCasesPage />} />
        <Route path="alarms/settings" element={<MobileAlarmSettingsPage />} />
        <Route path="alarms/settings/lines" element={<MobileAlarmLinesPage />} />
        <Route path="alarms/settings/setup" element={<MobileAlarmSetupPage />} />
        <Route path="*" element={<Navigate to="/m/overview" replace />} />
      </Routes>
    </MobileNavProvider>
  )
}
