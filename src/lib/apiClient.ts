/**
 * HTTP client for the HLViewer backend — a TypeScript port of the old
 * `services/api.js` ApiClient. Preserves its battle-tested behavior:
 *   - per-endpoint timeouts (a stalled TCP connection looks like a slow
 *     backend to fetch(), so heavy work gets generous timeouts and hot
 *     metadata fails fast so the idempotent retry can reconnect);
 *   - idempotent-only retries with exponential backoff (never retry
 *     POST/PATCH — a network blip after the server processed it would
 *     duplicate the submission);
 *   - transparent 401 re-auth via /auth/me (AUTO_LOGIN re-mints the cookie),
 *     replaying the original request once before dropping to login.
 * Auth is cookie/JWT — the token is HttpOnly and never touched by JS.
 */

const DEFAULT_API_URL = '/api'

// ── Per-endpoint request timeouts ──────────────────────────────────────────
const TIMEOUT_DPD = 610_000 // enterprise DPD polls — just above nginx's 600s
const TIMEOUT_HEAVY = 120_000 // long scans and calculations
const TIMEOUT_UPDATE_CHECK = 180_000 // fetching both repositories — above nginx's 170s
const TIMEOUT_LIGHT = 12_000 // instant, high-frequency metadata/config
const TIMEOUT_DEFAULT = 30_000 // archive data queries (daily/hourly/counts/…)

function timeoutForEndpoint(endpoint: string): number {
  if (/^\/enterprise\/volumes/.test(endpoint)) return TIMEOUT_DPD
  if (/^\/system-update\/check/.test(endpoint)) return TIMEOUT_UPDATE_CHECK
  // Звірка ФХП rebuilds a step function per line per parameter over the range.
  if (/^\/gas_routes\/\d+\/fhp_report/.test(endpoint)) return TIMEOUT_HEAVY
  // Counting or clearing an archive range scans the archive tables — for a
  // whole branch or all of them, every line's — so it must not inherit the
  // /lines budget.
  if (/^\/(dpd_)?lines\/(.*\/)?archive(\/|\?|$)/.test(endpoint)) return TIMEOUT_HEAVY
  // Training fits a model per station with a month held out at a time; the
  // analysis reruns the detector over everything stored.
  if (/^\/grs-model\/(train|analysis)/.test(endpoint)) return TIMEOUT_HEAVY
  // Merging a branch's configuration writes thousands of rows, and a preview is
  // the same merge rolled back.
  if (/^\/grmu_branch\/(config-import|\d+\/config-snapshots\/\d+\/apply)/.test(endpoint))
    return TIMEOUT_HEAVY
  if (/^\/(auth|config|lines|virtual_lines)/.test(endpoint)) return TIMEOUT_LIGHT
  return TIMEOUT_DEFAULT
}

// Enterprise volume fetches fan out into hundreds of DPD requests server-side;
// auto-retrying multiplies that load and never helps. One attempt only.
function retriesForEndpoint(endpoint: string, maxRetries: number): number {
  return /^\/enterprise\/volumes/.test(endpoint) ? 1 : maxRetries
}

export class ApiError extends Error {
  status: number | null
  url: string | null
  /** The server's own name of the refusal, where it gives one beside `detail`. */
  code: string | null
  constructor(
    message: string,
    status: number | null = null,
    url: string | null = null,
    code: string | null = null,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.url = url
    this.code = code
  }
}

/** The request got no answer at all: no network, no VPN, or a timeout. */
export const isConnectionError = (e: unknown): e is ApiError =>
  e instanceof ApiError && e.status === null

/**
 * The server could not answer, which says nothing about the session: no answer
 * at all, or a 5xx from the backend or from nginx in front of a stopped one.
 */
export const isServerUnavailable = (e: unknown): e is ApiError =>
  e instanceof ApiError && (e.status === null || e.status >= 500)

/** One entry of FastAPI's 422 body: which field failed and why. */
interface ValidationIssue {
  loc?: (string | number)[]
  msg?: string
}

/**
 * Error text out of a FastAPI `detail`. A 422 sends an ARRAY of per-field
 * issues, and stringifying it put the raw JSON in front of the user — the
 * field name that actually explains the failure was buried inside a `loc`
 * array. Name the fields instead: "c_time: Field required".
 */
export function formatDetail(detail: unknown): string {
  if (typeof detail === 'string') return detail
  if (!Array.isArray(detail)) return JSON.stringify(detail)
  const lines = (detail as ValidationIssue[])
    .map((issue) => {
      if (!issue || typeof issue !== 'object') return String(issue)
      // Drop the leading "body"/"query"/"path" — it names the part of the
      // request, not the field the person filled in.
      const field = (issue.loc ?? []).slice(1).join('.')
      const msg = issue.msg ?? 'Помилка валідації'
      return field ? `${field}: ${msg}` : msg
    })
    .filter(Boolean)
  return lines.length ? lines.join('; ') : JSON.stringify(detail)
}

// ── Session-expiry handling ────────────────────────────────────────────────
/**
 * Why the session ended. 'expired' needs no explanation — the token simply ran
 * out. The others do: the backend killed the session on purpose, either because
 * an admin changed what this account may do or because domain login was
 * switched off under a domain account, and a user dropped back to the login
 * form without being told why reads it as a bug.
 */
export type SessionLostReason = 'expired' | 'perms-changed' | 'domain-login-off'

/** Response header naming the sessions the backend ended on purpose. */
const SESSION_ENDED_HEADER = 'X-Session-Ended'
const DELIBERATE: readonly string[] = ['perms-changed', 'domain-login-off']

let _onSessionLost: ((reason: SessionLostReason) => void) | null = null
let _reauthPromise: Promise<boolean> | null = null

export function setSessionHandlers({
  onSessionLost,
}: { onSessionLost?: (reason: SessionLostReason) => void } = {}) {
  _onSessionLost = onSessionLost ?? null
}

/** Base URL for requests that bypass the JSON client (file download / upload). */
export function apiBaseUrl(): string {
  return resolveBaseUrl()
}

function resolveBaseUrl(): string {
  const w = window as unknown as { APP_CONFIG?: { API_URL?: string } }
  return w.APP_CONFIG?.API_URL || import.meta.env.VITE_API_URL || DEFAULT_API_URL
}

function tryReauth(baseUrl: string): Promise<boolean> {
  if (!_reauthPromise) {
    _reauthPromise = fetch(`${baseUrl}/auth/me`, { credentials: 'include' })
      .then((r) => r.ok)
      .catch(() => false)
      .finally(() => {
        _reauthPromise = null
      })
  }
  return _reauthPromise
}

type RequestOptions = RequestInit & {
  timeout?: number
  /** One attempt only, also of a request that could be repeated. */
  once?: boolean
  _reauthTried?: boolean
}

const MAX_RETRIES = 3
const RETRY_DELAY = 1000

async function makeRequest<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
  const baseUrl = resolveBaseUrl()
  const url = `${baseUrl}${endpoint}`
  const { timeout: timeoutOpt, headers, once, signal, _reauthTried = false, ...rest } = options
  const timeout = timeoutOpt ?? timeoutForEndpoint(endpoint)
  const maxRetries = once ? 1 : retriesForEndpoint(endpoint, MAX_RETRIES)
  const method = (rest.method || 'GET').toUpperCase()
  const isIdempotent =
    method === 'GET' || method === 'PUT' || method === 'DELETE' || method === 'HEAD'

  const requestOptions: RequestInit = {
    headers: {
      // A form has to name its own boundary, which only the browser knows.
      ...(rest.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      Accept: 'application/json',
      ...(headers as Record<string, string>),
    },
    credentials: 'include',
    mode: 'cors',
    ...rest,
  }

  // Called off by the caller: neither sent again nor taken for a lost session.
  const checkCancelled = () => {
    if (signal?.aborted) throw new ApiError('Request cancelled', null, url)
  }

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    checkCancelled()
    const controller = new AbortController()
    const cancel = () => controller.abort()
    signal?.addEventListener('abort', cancel)
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      const response = await fetch(url, { ...requestOptions, signal: controller.signal })
      clearTimeout(timer)

      if (!response.ok) {
        // Read the body before the re-auth branch: it can only be read once,
        // and the ApiError below needs it whichever way the branch goes.
        let detail = response.statusText
        let code: string | null = null
        try {
          const body = await response.json()
          if (body.detail) detail = formatDetail(body.detail)
          if (typeof body.code === 'string') code = body.code
        } catch {
          /* non-JSON error body */
        }

        checkCancelled()
        if (response.status === 401 && !endpoint.startsWith('/auth/')) {
          const renewed = !_reauthTried && (await tryReauth(baseUrl))
          checkCancelled()
          if (renewed) {
            return await makeRequest<T>(endpoint, { ...options, _reauthTried: true })
          }
          if (_onSessionLost) {
            const marker = response.headers.get(SESSION_ENDED_HEADER) ?? ''
            _onSessionLost(
              DELIBERATE.includes(marker) ? (marker as SessionLostReason) : 'expired',
            )
          }
        }

        throw new ApiError(detail, response.status, url, code)
      }

      if (response.status === 204 || response.headers.get('content-length') === '0') {
        return true as T
      }
      return (await response.json()) as T
    } catch (error) {
      clearTimeout(timer)
      checkCancelled()

      if (error instanceof ApiError && error.status && error.status >= 400 && error.status < 500) {
        throw error
      }

      const err = error as Error
      const isTimeout = err.name === 'AbortError'
      const canRetry = isIdempotent && attempt < maxRetries

      if (!canRetry) {
        if (isTimeout) throw new ApiError(`Request timed out after ${timeout}ms`, null, url)
        if (error instanceof ApiError) throw error
        if (err.name === 'TypeError' && /fetch|Failed to fetch/.test(err.message)) {
          throw new ApiError(`Connection failed — check if backend is running: ${err.message}`, null, url)
        }
        throw new ApiError(`Request failed: ${err.message || String(error)}`, null, url)
      }

      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY * attempt))
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  }
  // Unreachable — loop either returns or throws.
  throw new ApiError('Request failed', null, url)
}

type QueryParams = Record<string, string | number | boolean | Array<string | number> | null | undefined>

function buildQuery(params?: QueryParams): string {
  if (!params) return ''
  const sp = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined) continue
    if (Array.isArray(value)) value.forEach((v) => sp.append(key, String(v)))
    else sp.append(key, String(value))
  }
  const qs = sp.toString()
  return qs ? `?${qs}` : ''
}

export const api = {
  get: <T>(endpoint: string, params?: QueryParams) =>
    makeRequest<T>(`${endpoint}${buildQuery(params)}`, { method: 'GET' }),
  post: <T>(endpoint: string, data?: unknown) =>
    makeRequest<T>(endpoint, {
      method: 'POST',
      body: data !== undefined ? JSON.stringify(data) : undefined,
    }),
  /** Multipart upload. Like every POST it is sent once, never retried. */
  postForm: <T>(endpoint: string, form: FormData, params?: QueryParams) =>
    makeRequest<T>(`${endpoint}${buildQuery(params)}`, { method: 'POST', body: form }),
  put: <T>(
    endpoint: string,
    data?: unknown,
    options?: Pick<RequestOptions, 'signal' | 'once'>,
  ) =>
    makeRequest<T>(endpoint, {
      ...options,
      method: 'PUT',
      body: data !== undefined ? JSON.stringify(data) : undefined,
    }),
  patch: <T>(endpoint: string, data?: unknown) =>
    makeRequest<T>(endpoint, {
      method: 'PATCH',
      body: data !== undefined ? JSON.stringify(data) : undefined,
    }),
  delete: <T>(endpoint: string) => makeRequest<T>(endpoint, { method: 'DELETE' }),
  /** Escape hatch for streaming/custom requests (e.g. NDJSON enterprise stream). */
  raw: makeRequest,
  resolveBaseUrl,
}
