import { createContext, use, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  isServerUnavailable,
  setSessionHandlers,
  type ApiError,
  type SessionLostReason,
} from '@/lib/apiClient'
import { choiceQueue } from '@/lib/notifyChoice'
import { queryClient } from '@/lib/queryClient'
import type { User } from '@/types'
import { authApi } from './authApi'

/**
 * Whose session this browser holds. Outlives the page, so that a session that
 * ran out while it was closed can be told from nobody having been here. Gone
 * after a logout, in another tab too.
 */
const OWNER_KEY = 'hlv-session-user'

function sessionOwner(): string | null {
  try {
    return localStorage.getItem(OWNER_KEY)
  } catch {
    return null
  }
}

function rememberOwner(username: string | null): void {
  try {
    if (username == null) localStorage.removeItem(OWNER_KEY)
    else localStorage.setItem(OWNER_KEY, username)
  } catch {
    // Storage is blocked: an expired session then looks like a logout.
  }
}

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
  /**
   * Whose session ran out. Null after a logout and after a session the server
   * ended on purpose. Cleared when the same person logs in; with somebody else
   * logged in it stays until `forgetExpired`.
   */
  expiredUser: string | null
  forgetExpired: () => void
  login: (username: string, password: string, rememberMe?: boolean) => Promise<void>
  logout: () => Promise<void>
}

const UserContext = createContext<UserContextValue | null>(null)

/** Nothing one user was given, or was still saving, may reach the next one. */
function forgetUserData() {
  choiceQueue(queryClient).reset()
  queryClient.clear()
}

export function UserProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [serverError, setServerError] = useState<ApiError | null>(null)
  const [sessionNotice, setSessionNotice] = useState<SessionLostReason | null>(null)
  const [expiredUser, setExpiredUser] = useState<string | null>(null)
  const forgetExpired = useCallback(() => setExpiredUser(null), [])
  /** Who is logged in here: another tab may have changed the stored name. */
  const current = useRef<string | null>(null)

  const enter = useCallback((data: User) => {
    if (current.current && current.current !== data.username) forgetUserData()
    current.current = data.username
    rememberOwner(data.username)
    setUser(data)
    setExpiredUser((was) => (was === data.username ? null : was))
  }, [])

  const retrySession = useCallback(
    () =>
      authApi
        .me()
        .then((data) => {
          enter(data)
          setServerError(null)
        })
        .catch((err: unknown) => {
          setUser(null)
          const unavailable = isServerUnavailable(err)
          setServerError(unavailable ? err : null)
          if (!unavailable) setExpiredUser(sessionOwner())
        }),
    [enter],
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
        const owner = sessionOwner() && (current.current ?? sessionOwner())
        current.current = null
        setUser(null)
        if (reason === 'expired') {
          // The first of several refusals knows best whose session it was.
          setExpiredUser((was) => was ?? owner)
        } else {
          rememberOwner(null)
          setExpiredUser(null)
        }
        // The backend scopes most answers by the user's branches, and the
        // cache holds them for five minutes — without this the next person to
        // log in on this browser reads the previous one's tree of філії.
        forgetUserData()
        // Only a session the backend ended on purpose is worth a notice; an
        // ordinary expiry is what the login form is for.
        setSessionNotice(reason === 'expired' ? null : reason)
      },
    })
    return () => setSessionHandlers({ onSessionLost: undefined })
  }, [])

  const login = async (username: string, password: string, rememberMe = false) => {
    const data = await authApi.login(username, password, rememberMe)
    enter(data)
    setSessionNotice(null)
  }

  const logout = async () => {
    await authApi.logout()
    current.current = null
    rememberOwner(null)
    setExpiredUser(null)
    setUser(null)
    forgetUserData()
    setSessionNotice(null)
  }

  return (
    <UserContext
      value={{
        user,
        loading,
        serverError,
        retrySession,
        sessionNotice,
        expiredUser,
        forgetExpired,
        login,
        logout,
      }}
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
