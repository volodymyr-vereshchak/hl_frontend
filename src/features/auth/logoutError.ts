import { ApiError, isConnectionError } from '@/lib/apiClient'
import { fill } from '@/lib/text'

/**
 * Why a logout did not happen, for the line under «Ви не вийшли…». The
 * session cookie can only be cleared by the server, so a logout that did not
 * reach it leaves the user logged in.
 */
export function logoutErrorText(error: unknown, t: (key: string) => string): string {
  if (isConnectionError(error)) return `${t('connNoServer')}. ${t('connLoginHint')}`
  const status = error instanceof ApiError ? error.status : null
  return fill(t('connServerStatus'), { status: status ?? '—' })
}
