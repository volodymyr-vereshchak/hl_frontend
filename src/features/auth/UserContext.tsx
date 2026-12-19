import { createContext, use, useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  isServerUnavailable,
  setSessionHandlers,
  type ApiError,
  type SessionLostReason,
} from '@/lib/apiClient'
import { queryClient } from '@/lib/queryClient'
import type { User } from '@/types'
import { authApi } from './authApi'

interface UserContextValue {
  user: User | null
  loading: boolean
  /**
   * Set when the server could not say who is logged in. Not the same as being
   * logged out: the session is still there and `retrySession` asks again.
   */
  serverError: ApiError | null
  retrySession: () => Promise<void>
  /** Why the last session ended, for the login screen to explain itself. */
  sessionNotice: SessionLostReason | null
  login: (username: string, password: string, rememberMe?: boolean) => Promise<void>
  logout: () => Promise<void>
}

const UserContext = createContext<UserContextValue | null>(null)

export function UserProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [serverError, setServerError] = useState<ApiError | null>(null)
  const [sessionNotice, setSessionNotice] = useState<SessionLostReason | null>(null)

  const retrySession = useCallback(
    () =>
      authApi
        .me()
        .then((data) => {
          setUser(data)
          setServerError(null)
        })
        .catch((err: unknown) => {
          setUser(null)
          setServerError(isServerUnavailable(err) ? err : null)
        }),
    [],
  )

  // Hydrate the session on mount.
  useEffect(() => {
    void retrySession().finally(() => setLoading(false))
  }, [retrySession])

  // When a 401 + transparent /auth/me re-auth both fail, the session is truly
  // gone → drop to the login screen instead of looping on failing requests.
  useEffect(() => {
    setSessionHandlers({
      onSessionLost: (reason) => {
        setUser(null)
        // The backend scopes most answers by the user's branches, and the
        // cache holds them for five minutes — without this the next person to
        // log in on this browser reads the previous one's tree of філії.
        queryClient.clear()
        // Only a session the backend ended on purpose is worth a notice; an
        // ordinary expiry is what the login form is for.
        setSessionNotice(reason === 'expired' ? null : reason)
      },
    })
    return () => setSessionHandlers({ onSessionLost: undefined })
  }, [])

  const login = async (username: string, password: string, rememberMe = false) => {
    const data = await authApi.login(username, password, rememberMe)
    setUser(data)
    setSessionNotice(null)
  }

  const logout = async () => {
    await authApi.logout()
    setUser(null)
    queryClient.clear()
    setSessionNotice(null)
  }

  return (
    <UserContext
      value={{ user, loading, serverError, retrySession, sessionNotice, login, logout }}
    >
      {children}
    </UserContext>
  )
}

export function useUser(): UserContextValue {
  const ctx = use(UserContext)
  if (!ctx) throw new Error('useUser must be used within UserProvider')
  return ctx
}
