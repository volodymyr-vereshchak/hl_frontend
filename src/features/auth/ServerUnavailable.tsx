import { useState } from 'react'
import { Button, Center, Stack, Text } from '@mantine/core'
import { IconRefresh, IconServerOff, IconWifiOff } from '@tabler/icons-react'
import { lastDataTime } from '@/lib/lastDataTime'
import { fill } from '@/lib/text'
import { isPhone } from '@/lib/uiVersion'
import { useLanguage } from '@/locales/LanguageContext'
import { useUser } from './UserContext'

/**
 * Shown instead of the login form when nobody could say whether the user is
 * logged in. The login form here read as "your session is gone", while the
 * session was fine and only the network was not.
 */
export function ServerUnavailable() {
  const { serverError, retrySession } = useUser()
  const { t } = useLanguage()
  const [retrying, setRetrying] = useState(false)
  const offline = serverError?.status == null
  const Icon = offline ? IconWifiOff : IconServerOff
  const last = lastDataTime()

  const retry = async () => {
    setRetrying(true)
    await retrySession()
    setRetrying(false)
  }

  return (
    <Center h="100dvh" px="lg">
      <Stack align="center" gap={8} maw={420} ta="center" role="alert">
        <Icon size={40} stroke={1.5} color="var(--hlv-m-dim)" />
        <Text fw={600} fz="lg" ff="'Space Grotesk Variable', 'Inter Variable', sans-serif">
          {offline ? t('connNoServer') : t('errorLoading')}
        </Text>
        <Text size="sm" c="var(--hlv-m-dim)">
          {offline
            ? t(isPhone() ? 'connCheckVpn' : 'connCheckNetwork')
            : fill(t('connServerStatus'), { status: serverError?.status ?? '—' })}
          {last && (
            <>
              <br />
              {fill(t('connLastData'), { time: last })}
            </>
          )}
        </Text>
        <Button
          mt="sm"
          size="lg"
          miw={200}
          bg="petrol.7"
          c="white"
          leftSection={<IconRefresh size={18} />}
          loading={retrying}
          onClick={() => void retry()}
        >
          {t('retry')}
        </Button>
      </Stack>
    </Center>
  )
}
