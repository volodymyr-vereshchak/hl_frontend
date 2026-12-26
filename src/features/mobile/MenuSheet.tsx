import { useState, type ReactNode } from 'react'
import { useMantineColorScheme } from '@mantine/core'
import {
  IconAlertTriangle,
  IconBell,
  IconChevronRight,
  IconDeviceDesktop,
  IconLogout,
  IconWifiOff,
} from '@tabler/icons-react'
import { useLocation } from 'react-router-dom'
import { useUser } from '@/features/auth/UserContext'
import { logoutErrorText } from '@/features/auth/logoutError'
import { useAndroidApp } from '@/lib/androidApp'
import { fill, plural } from '@/lib/text'
import { desktopPathFor, rememberUiChoice } from '@/lib/uiVersion'
import { languages, type Language } from '@/locales'
import { useLanguage } from '@/locales/LanguageContext'
import { cx } from './format'
import { useMobileStore } from './mobileStore'
import { useMobileNav } from './nav'
import { Segmented, type SheetContent } from './parts'
import { alarmsPath, useAlarmSummary, useNotifySettings } from './useAlarms'
import s from './mobile.module.css'

/** «Аварії» and «Повідомлення», each with its state in a line where it is known. */
function AlarmRows() {
  const { t } = useLanguage()
  const { visit } = useMobileNav()
  const summary = useAlarmSummary('last', 'mine', false).data
  const settings = useNotifySettings().data
  const { state } = useAndroidApp()
  const resetGroups = useMobileStore((st) => st.resetAlarmGroups)
  const unseen = state?.unseen

  const types = settings?.alarms.filter((a) => settings.alarm_ids.includes(a.id)).length

  const alarms = !summary
    ? null
    : !summary.lines_total
      ? t('mNoLinesChosen')
      : types === 0
        ? t('mNoTypesChosen')
        : fill(t('mMenuAlarms'), { n: summary.lines_with_alarms, m: summary.lines_ongoing })

  const choice = settings && [
    `${settings.lines_total} ${plural(settings.lines_total, t('mLines'))}`,
    types ? `${types} ${plural(types, t('mAlarmTypes'))}` : t('mNoTypesChosen'),
  ]
  const enabled = state && t(state.enabled ? 'mNotifyOn' : 'mNotifyOff')
  const notify =
    state?.enabled && state.notifications !== 'granted'
      ? t('mOnButHidden')
      : [...(enabled ? [enabled] : []), ...(choice ?? [])].join(' · ')

  const row = (icon: ReactNode, title: string, note: string | null, open: () => void, mark?: string) => (
    <button type="button" className={s.pick} onClick={open}>
      {icon}
      <span className={s.pickText}>
        <span className={s.bold}>{title}</span>
        {mark && <span className={cx(s.tag, s.tagAmber, s.pickMark)}>{mark}</span>}
        {note && <span className={s.pickNote}>{note}</span>}
      </span>
      <IconChevronRight size={20} />
    </button>
  )
  const openAlarms = () => {
    if (!unseen) return visit('/m/alarms')
    // All of them in sight: the period that has them, no group folded.
    resetGroups()
    visit(`${alarmsPath(unseen.period, 'mine')}&open=all`, true)
  }
  return (
    <>
      {row(<IconAlertTriangle size={20} />, t('mAlarms'), alarms, openAlarms)}
      {row(
        <IconBell size={20} />,
        t('mNotifications'),
        notify,
        () => visit('/m/alarms/settings'),
        state?.update ? t('mUpdateMark') : undefined,
      )}
    </>
  )
}

function MenuBody() {
  const { t, currentLanguage, changeLanguage } = useLanguage()
  const { user, logout } = useUser()
  const { colorScheme, setColorScheme } = useMantineColorScheme()
  const { replace } = useMobileNav()
  const { pathname } = useLocation()
  const [leaving, setLeaving] = useState(false)
  const [logoutError, setLogoutError] = useState<unknown>(null)
  if (!user) return null

  const handleLogout = async () => {
    setLogoutError(null)
    setLeaving(true)
    try {
      await logout()
    } catch (err) {
      // The session cookie can only be cleared by the server.
      setLogoutError(err)
    } finally {
      setLeaving(false)
    }
  }

  const name = user.display_name?.trim() || user.username
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase()

  return (
    <>
      <div className={s.person}>
        <span className={s.avatar}>{initials}</span>
        <div>
          <div className={s.bold}>{name}</div>
          <div className={cx(s.xs, s.dim)}>
            {t(user.role === 'admin' ? 'roleAdmin' : 'roleViewer')}
          </div>
        </div>
      </div>

      <AlarmRows />

      <div className={s.cap} style={{ marginTop: 12 }}>
        {t('mTheme')}
      </div>
      <Segmented
        className={s.inSheet}
        value={colorScheme === 'light' ? 'light' : 'dark'}
        options={[
          { value: 'light', label: t('mThemeLight') },
          { value: 'dark', label: t('mThemeDark') },
        ]}
        onChange={setColorScheme}
      />
      <div className={s.cap}>{t('languageLabel')}</div>
      <Segmented<Language>
        className={s.inSheet}
        value={currentLanguage}
        options={[...languages].reverse().map((l) => ({ value: l.code, label: l.name }))}
        onChange={changeLanguage}
      />

      <button
        type="button"
        className={s.pick}
        onClick={() => {
          rememberUiChoice('desktop')
          replace(desktopPathFor(pathname))
        }}
      >
        <IconDeviceDesktop size={20} />
        <span className={s.pickText}>
          {t('mFullVersion')}
          <span className={s.pickNote}>{t('mFullVersionHint')}</span>
        </span>
        <IconChevronRight size={20} />
      </button>
      <button type="button" className={cx(s.pick, s.danger)} disabled={leaving}
        onClick={() => void handleLogout()}
      >
        <IconLogout size={20} />
        <span className={s.pickText}>{t('logout')}</span>
      </button>
      {logoutError != null && (
        <div className={cx(s.alert, s.alertAmber)} style={{ marginTop: 12 }} role="alert">
          <IconWifiOff size={20} />
          <div>
            <div className={s.bold}>{t('mStillLoggedIn')}</div>
            {logoutErrorText(logoutError, t)}
          </div>
        </div>
      )}
    </>
  )
}

export function useMenuContent(): SheetContent {
  const { t } = useLanguage()
  return { title: t('mMenu'), body: <MenuBody /> }
}
