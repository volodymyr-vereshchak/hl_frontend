import { useState, type FormEvent } from 'react'
import { Checkbox, PasswordInput, TextInput } from '@mantine/core'
import { IconAlertTriangle, IconGauge, IconShieldLock, IconWifiOff } from '@tabler/icons-react'
import { useUser } from '@/features/auth/UserContext'
import { isInAndroidApp } from '@/lib/androidApp'
import { ApiError, isConnectionError } from '@/lib/apiClient'
import { useLanguage } from '@/locales/LanguageContext'
import { cx } from './format'
import s from './mobile.module.css'

/**
 * The login form of the phone interface. No `autoFocus`: the keyboard would
 * cover the form the moment it opens.
 */
export function MobileLoginPage() {
  const { login, sessionNotice, expiredUser } = useUser()
  const { t } = useLanguage()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(isInAndroidApp)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      await login(username, password, rememberMe)
    } catch (err) {
      setError(err)
    } finally {
      setLoading(false)
    }
  }

  // Only an answer about the credentials is worth printing as it came.
  const refusal =
    error instanceof ApiError && error.status && error.status < 500
      ? error.message
      : t('loginError')

  return (
    <div className={s.login}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <span className={s.brandIcon}>
          <IconGauge size={26} />
        </span>
        <div>
          <div style={{ font: '700 19px/1.1 var(--mantine-font-family-headings)' }}>
            {t('loginTitle')}
          </div>
          <div className={cx(s.sm, s.dim)}>{t('loginSubtitle')}</div>
        </div>
      </div>

      {/* Not the red alert of a wrong password: the password was never checked. */}
      {isConnectionError(error) && (
        <div className={cx(s.alert, s.alertAmber)} style={{ margin: '20px 0 0' }} role="alert">
          <IconWifiOff size={20} />
          <div>
            <div className={s.bold}>{t('connNoServer')}</div>
            {t('connLoginHint')}
          </div>
        </div>
      )}
      {expiredUser && !sessionNotice && (
        <div className={cx(s.alert, s.alertAmber)} style={{ margin: '20px 0 0' }} role="status">
          <IconShieldLock size={20} />
          <div>
            <div className={s.bold}>{t('mSignInAgain')}</div>
            {t('mSessionExpired')} {isInAndroidApp() && t('mSessionExpiredApp')}
          </div>
        </div>
      )}
      {sessionNotice && (
        <div className={cx(s.alert, s.alertAmber)} style={{ margin: '20px 0 0' }}>
          <IconShieldLock size={20} />
          <div>
            {t(
              sessionNotice === 'domain-login-off'
                ? 'sessionDomainLoginOff'
                : 'sessionRightsChanged',
            )}
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <TextInput
          mt="md"
          size="lg"
          label={t('loginUsername')}
          styles={{ label: { fontSize: 13, marginBottom: 4 } }}
          withAsterisk={false}
          value={username}
          onChange={(e) => setUsername(e.currentTarget.value)}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
        />
        <PasswordInput
          mt="md"
          size="lg"
          label={t('loginPassword')}
          styles={{ label: { fontSize: 13, marginBottom: 4 } }}
          withAsterisk={false}
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
          autoComplete="current-password"
          required
        />
        <Checkbox
          my="md"
          size="md"
          label={t('loginRemember')}
          description={isInAndroidApp() && t('mRememberHint')}
          checked={rememberMe}
          onChange={(e) => setRememberMe(e.currentTarget.checked)}
        />
        {error != null && !isConnectionError(error) && (
          <div className={cx(s.alert, s.alertRed)} role="alert">
            <IconAlertTriangle size={20} />
            <div>{refusal}</div>
          </div>
        )}
        <div style={{ display: 'flex' }}>
          <button type="submit" className={cx(s.btn, s.primary)} disabled={loading}>
            {loading ? t('loginSubmitting') : t('loginSubmit')}
          </button>
        </div>
      </form>
    </div>
  )
}
