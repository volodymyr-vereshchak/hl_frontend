import { useSyncExternalStore } from 'react'
import { gasDayOf } from '@/domain/gasPeriod'

const RESUME_EVENTS = ['focus', 'pageshow'] as const

function subscribe(onChange: () => void) {
  // A phone stops timers in the background, so the events catch the resume
  // and the timer catches an app left open across the contract hour.
  const timer = setInterval(onChange, 30_000)
  document.addEventListener('visibilitychange', onChange)
  RESUME_EVENTS.forEach((e) => window.addEventListener(e, onChange))
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onChange)
    RESUME_EVENTS.forEach((e) => window.removeEventListener(e, onChange))
  }
}

/** The current gas day; re-renders when it changes. */
export const useGasDay = () => useSyncExternalStore(subscribe, () => gasDayOf(new Date()))
