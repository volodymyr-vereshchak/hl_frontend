import type { TrailItem } from '@/features/mobile/nav'
import { resetMobileStore } from '@/features/mobile/mobileStore'
import { isMobilePath } from '@/lib/uiVersion'
import { useSelectionStore } from '@/store/selectionStore'
import type { router as appRouter } from './router'

type Router = Pick<typeof appRouter, 'state' | 'navigate' | 'subscribe'>

/** Entries of the phone interface underneath the current one, its own sheet's included. */
function entriesUnder(router: Router): number {
  const state = router.state.location.state as { trail?: TrailItem[]; sheet?: unknown } | null
  // A screen left through a sheet takes two entries: its own and the sheet's.
  const trail = (state?.trail ?? []).reduce((n, x) => n + (x.at ? 2 : 1), 0)
  const steps = trail + (state?.sheet ? 1 : 0)
  // The browser's count of the app's own entries, so as never to step out of it.
  const { idx } = (window.history.state ?? {}) as { idx?: number }
  return idx == null ? steps : Math.min(steps, idx)
}

/**
 * Whether the phone interface was already in use in this tab, as opposed to an
 * address just opened: a link followed while logged out still has to work.
 */
export const wasInside = (router: Router) =>
  isMobilePath(router.state.location.pathname) && entriesUnder(router) > 0

/**
 * Clears the phone interface after a logout, a session the server ended, or a
 * login by somebody else than the one whose session ran out, so the next
 * person to log in does not land on the previous one's line, period or sheet,
 * neither at once nor by Back.
 * Theme, language and the choice of interface belong to the device and stay.
 *
 * The router outlives the login screen, hence the address has to be moved.
 * Resolves once it is.
 */
export async function endMobileSession(router: Router): Promise<void> {
  resetMobileStore()
  // The desktop interface keeps its line over a login, as it always has.
  if (!isMobilePath(router.state.location.pathname)) return
  useSelectionStore.getState().selectLine(null, null)

  const goHome = () => router.navigate('/m/overview', { replace: true, state: null })
  const steps = entriesUnder(router)
  if (!steps) return goHome()

  // Step off every sheet and screen first, then replace the lowest of them:
  // whatever is left underneath would stay one Back away.
  await new Promise<void>((resolve) => {
    const finish = () => {
      stop()
      clearTimeout(timer)
      resolve()
    }
    const key = router.state.location.key
    const stop = router.subscribe((next) => {
      if (next.location.key !== key) finish()
    })
    const timer = setTimeout(finish, 500)
    void router.navigate(-steps)
  })
  await goHome()
}
