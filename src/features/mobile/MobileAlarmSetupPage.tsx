import { useEffect, useState, type ReactNode } from 'react'
import { IconCheck, IconInfoCircle } from '@tabler/icons-react'
import { androidApp, canCall, useAndroidApp } from '@/lib/androidApp'
import { useLanguage } from '@/locales/LanguageContext'
import { Alert, SheetScreen, useUnder } from './alarmParts'
import { cx } from './format'
import { useMobileNav } from './nav'
import { useNotifySettings } from './useAlarms'
import s from './mobile.module.css'

function Step({
  n,
  done,
  title,
  text,
  doneText,
  action,
}: {
  n: number
  done: boolean
  title: string
  text: string
  doneText?: string
  action?: ReactNode
}) {
  const { t } = useLanguage()
  return (
    <div className={s.step}>
      <span className={cx(s.stepNo, done && s.stepDone)}>{done ? <IconCheck size={16} /> : n}</span>
      <div>
        <div className={s.bold}>{title}</div>
        <div className={cx(s.sm, s.dim)}>{done ? (doneText ?? t('mAllowed')) : text}</div>
        {!done && action}
      </div>
    </div>
  )
}

/**
 * The two permissions, each explained before Android asks: it stops asking after
 * two refusals. The third step is advice, and never in the way of finishing.
 */
export function MobileAlarmSetupPage() {
  const { t } = useLanguage()
  const { goBack, replace } = useMobileNav()
  const { inApp, state, reports, setEnabled } = useAndroidApp()
  const settings = useNotifySettings({ enabled: inApp })
  /** Reports of the app there had been when the background permission was asked for. */
  const [askedAt, setAskedAt] = useState<number | null>(null)
  /** The step stays, as done, once the pause is switched off. */
  const paused = state?.unusedPause === true
  const [hadPause, setHadPause] = useState(paused)
  if (paused && !hadPause) setHadPause(true)
  useUnder('alarmSettings', '/m/alarms/settings')

  // Nothing to give permissions to.
  const lost = !state
  useEffect(() => {
    if (lost) replace('/m/alarms/settings')
  }, [lost, replace])
  if (!state) return null

  const shown = state.notifications === 'granted'
  const background = state.background === 'allowed'
  const refused = shown && !background && askedAt != null && reports > askedAt
  const answered = shown && (background || refused)
  const pickLines = settings.data?.lines_total === 0

  const finish = () => {
    setEnabled(true)
    if (pickLines) replace('/m/alarms/settings/lines')
    else goBack()
  }

  const footer =
    answered ? (
      <button type="button" className={cx(s.btn, background && s.primary)} onClick={finish}>
        {background ? t(pickLines ? 'mDonePickLines' : 'mDone') : t('mGoOnWithout')}
      </button>
    ) : (
      <button type="button" className={s.btn} onClick={goBack}>
        {t('mNotNow')}
      </button>
    )

  const denied = state.notifications === 'denied'
  return (
    <SheetScreen title={t('mSetupTitle')} footer={footer}>
      <div className={cx(s.sm, s.dim)}>{t('mSetupIntro')}</div>
      <Step
        n={1}
        done={shown}
        title={t('mStepNotify')}
        text={t(denied ? 'mStepNotifyDenied' : 'mStepNotifyHint')}
        action={
          denied ? (
            <button type="button" className={s.btn} onClick={androidApp.openNotificationSettings}>
              {t('mOpenPhoneSettings')}
            </button>
          ) : (
            <button
              type="button"
              className={cx(s.btn, s.primary)}
              onClick={androidApp.requestNotifications}
            >
              {t('mAllowNotify')}
            </button>
          )
        }
      />
      <Step
        n={2}
        done={background}
        title={t('mStepBackground')}
        text={t(refused ? 'mStepBackgroundDenied' : 'mStepBackgroundHint')}
        action={
          // One question at a time.
          shown && (
            <button
              type="button"
              className={cx(s.btn, !refused && s.primary)}
              onClick={() => {
                setAskedAt(reports)
                androidApp.requestBackground()
              }}
            >
              {t(refused ? 'mTryAgain' : 'mAllowBackground')}
            </button>
          )
        }
      />
      {hadPause && (
        <Step
          n={3}
          done={!paused}
          title={t('mStepPause')}
          text={t('mStepPauseHint')}
          doneText={t('mStepPauseDone')}
          action={
            answered &&
            canCall('openUnusedAppSettings') && (
              <button type="button" className={s.btn} onClick={androidApp.openUnusedAppSettings}>
                {t('mOpenSettings')}
              </button>
            )
          }
        />
      )}
      {state.autostartHint && answered && (
        <Alert
          tone="amber"
          className={s.alertSetup}
          icon={<IconInfoCircle size={20} />}
          title={t('mAutostartTitle')}
        >
          {t('mAutostart')}
        </Alert>
      )}
    </SheetScreen>
  )
}
