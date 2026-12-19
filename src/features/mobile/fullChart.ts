/**
 * The chart on the whole screen: the browser's full screen and a landscape
 * lock where they are allowed, and the phone's own rotation.
 *
 * Neither the Fullscreen API nor `screen.orientation.lock` is limited to
 * secure contexts, so both are available on the plain-HTTP site. Both can
 * still refuse: full screen needs a tap to start from, the lock works only in
 * full screen on Android browsers, and an iPhone has neither for a page. A
 * refusal changes nothing: the view is a fixed layer over the page anyway, it
 * just keeps the browser bars and the orientation the phone is held in.
 */
import { useEffect, useRef } from 'react'

/** The view is open and wants full screen; the browser may still be answering. */
let wanted = false
/** Set while this view asked for full screen, so leaving it can close the view. */
let entered = false

interface Lockable {
  lock?: (orientation: string) => Promise<void>
  unlock?: () => void
}
const orientation = () =>
  (typeof screen !== 'undefined' ? screen.orientation : undefined) as Lockable | undefined

const unlock = () => {
  try {
    orientation()?.unlock?.()
  } catch {
    // Nothing was locked.
  }
}
const leaveFullscreen = () => {
  if (document.fullscreenElement) document.exitFullscreen()?.catch(() => {})
}

/** Full screen and landscape, as far as the browser allows. Call from a tap. */
export function enterFullChart(): void {
  const el = document.documentElement
  if (!document.fullscreenEnabled || typeof el.requestFullscreen !== 'function') return
  wanted = true
  // Inside a promise, so that a browser that throws at once, or answers with no
  // promise, does not leave the tap without effect.
  new Promise<void>((resolve) => resolve(el.requestFullscreen({ navigationUI: 'hide' })))
    .then(async () => {
      // Closed while the browser was answering: nobody is left to undo it later.
      if (!wanted) return leaveFullscreen()
      entered = true
      await orientation()?.lock?.('landscape')
      if (!wanted) unlock()
    })
    .catch(() => {
      // Refused or not supported: the view stays a layer over the page.
    })
}

/** Back to the page as it was. Safe to call when nothing was entered. */
export function exitFullChart(): void {
  const wasEntered = entered
  entered = false
  wanted = false
  unlock()
  if (wasEntered) leaveFullscreen()
}

/**
 * Whether the phone itself is held sideways. The on-screen keyboard also makes
 * the page wider than tall, so the media query alone is not enough: the screen
 * says how it is turned, and where it does not, a field being typed in does.
 */
function heldSideways(query: MediaQueryList): boolean {
  const type = (screen.orientation as ScreenOrientation | undefined)?.type
  if (type) return type.startsWith('landscape')
  return query.matches && !document.activeElement?.matches('input, textarea, [contenteditable]')
}

/**
 * Opens the full view when the phone is turned to landscape, unless another
 * sheet (`busy`) is open: that one would be lost. Closes the view when
 * turned back or when the browser leaves full screen (its own Back does that
 * first), and leaves full screen when the view closes.
 */
export function useFullChart(
  full: boolean,
  onOpen: (auto: boolean) => void,
  onClose: () => void,
  busy = false,
): void {
  const latest = useRef({ full, busy, onOpen, onClose })
  latest.current = { full, busy, onOpen, onClose }

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(orientation: landscape)')
    const changed = () => {
      const { full: open, onOpen: openIt, onClose: closeIt } = latest.current
      if (!open) {
        if (query.matches && !latest.current.busy && heldSideways(query)) openIt(true)
      } else if (!query.matches) {
        exitFullChart()
        closeIt()
      }
    }
    query.addEventListener('change', changed)
    return () => query.removeEventListener('change', changed)
  }, [])

  useEffect(() => {
    const left = () => {
      if (document.fullscreenElement || !entered) return
      entered = false
      if (latest.current.full) latest.current.onClose()
    }
    document.addEventListener('fullscreenchange', left)
    return () => document.removeEventListener('fullscreenchange', left)
  }, [])

  // However the view closed — ✕, Back, another screen — the page comes back.
  useEffect(() => {
    if (!full) exitFullChart()
    return () => {
      if (full) exitFullChart()
    }
  }, [full])
}
