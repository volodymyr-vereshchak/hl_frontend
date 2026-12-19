import { useEffect, useState } from 'react'

const SLOW_AFTER_MS = 8_000

/**
 * True once `pending` has lasted too long to pass for ordinary loading.
 *
 * With the VPN off a request hangs rather than fails, and the API client tries
 * three times before it gives up, so the error itself may take over a minute.
 */
export function useSlow(pending: boolean): boolean {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!pending) return
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [pending])
  return pending && slow
}
