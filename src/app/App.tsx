import { Suspense, useEffect, useRef } from 'react'
import { Center, Loader, Stack, Text } from '@mantine/core'
import { RouterProvider } from 'react-router-dom'
import { useUser } from '@/features/auth/UserContext'
import { useLanguage } from '@/locales/LanguageContext'
import { LoginPage } from '@/features/auth/LoginPage'
import { ServerUnavailable } from '@/features/auth/ServerUnavailable'
import { isMobilePath } from '@/lib/uiVersion'
import { useSlow } from '@/lib/useSlow'
import { endMobileSession, wasInside } from './endMobileSession'
import { MobileLoginPage } from './lazyPages'
import { router } from './router'

function AppLoading({ hint }: { hint?: string }) {
  const { t } = useLanguage()
  return (
    <Center h="100dvh">
      <Stack align="center" gap="sm">
        <Loader color="petrol" />
        <Text c="dimmed" size="sm" ta="center" px="lg">
          {hint ?? t('appLoading')}
        </Text>
      </Stack>
    </Center>
  )
}

/** Auth gate: loading → no server → login → authenticated app. */
export function App() {
  const { user, loading, serverError, expiredUser, forgetExpired } = useUser()
  const { t } = useLanguage()
  // The login screen stands outside the router, so the address says which
  // interface it belongs to.
  const mobile = isMobilePath(window.location.pathname)
  // Somebody other than the one whose session ran out on this very address.
  const stranger = mobile && !!user && !!expiredUser
  // Somebody was here and no longer is.
  const hadUser = useRef(false)
  useEffect(() => {
    if (loading || serverError) return
    // Or the session ended while the page was closed: then the history tells.
    if (user) {
      // The same person goes on where the session ran out; anybody else starts
      // from the overview, before the screen of the previous one is drawn.
      if (stranger) void endMobileSession(router).then(forgetExpired)
      else if (expiredUser) forgetExpired()
    } else if (hadUser.current || wasInside(router)) {
      // A session that ran out waits on its address for whoever logs in.
      if (!mobile || !expiredUser) void endMobileSession(router)
    }
    hadUser.current = !!user
  }, [user, loading, serverError, mobile, stranger, expiredUser, forgetExpired])

  const slow = useSlow(loading && mobile)

  if (loading) {
    return <AppLoading hint={slow ? `${t('connSlow')}. ${t('connSlowHint')}` : undefined} />
  }

  if (serverError) return <ServerUnavailable />

  if (!user) {
    if (!mobile) return <LoginPage />
    return (
      <Suspense fallback={<AppLoading />}>
        <MobileLoginPage />
      </Suspense>
    )
  }

  if (stranger) return <AppLoading />

  return <RouterProvider router={router} />
}
