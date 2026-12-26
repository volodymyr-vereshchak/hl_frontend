/**
 * The bridge to the Android app, which shows this site in a WebView and does
 * the background checks. `window.HLViewerApp` exists only inside it; in a
 * browser every call here does nothing.
 *
 * The app is installed by hand and may be older or newer than the site, so
 * nothing it says is taken for granted.
 */
import { useCallback, useEffect, useState } from 'react'
import type { AlarmPeriod } from '@/api/notify'

interface AndroidBridge {
  getState(): string
  setEnabled(on: boolean): void
  requestNotifications(): void
  requestBackground(): void
  openNotificationSettings(): void
  openServerSettings(): void
  openUnusedAppSettings(): void
  /** Downloads the newer version, then asks to install it, then installs: by the state. */
  updateApp(): void
  alarmsSeen(token: string): void
}

declare global {
  interface Window {
    HLViewerApp?: Partial<AndroidBridge>
  }
}

/** Alarms the app has announced and nobody has looked at yet. */
export interface UnseenAlarms {
  /** The shortest period of the summary that has them all. */
  period: AlarmPeriod
  /** Stands for exactly these alarms. */
  token: string
}

/** A newer version of the app on the server, and how far the app is with it. */
export interface AppUpdate {
  version: string
  state: 'available' | 'downloading' | 'ready' | 'failed'
  /** Whole percent, null when not known. */
  progress: number | null
}

export interface AndroidState {
  appVersion: string
  enabled: boolean
  notifications: 'granted' | 'denied' | 'not_asked'
  background: 'allowed' | 'restricted'
  /** Android takes the permissions away from an app long not opened; null when not known. */
  unusedPause: boolean | null
  lastCheck: Date | null
  lastCheckResult: 'ok' | 'no_contact' | 'signed_out' | null
  unseen: UnseenAlarms | null
  update: AppUpdate | null
  serverUrl: string
  /** This make of phone has an "autostart" switch no app can ask for. */
  autostartHint: boolean
}

/** Fired by the app whenever its state may have changed. */
export const ANDROID_STATE_EVENT = 'hlviewer-app-state'

export const isInAndroidApp = () => window.HLViewerApp != null

function call<K extends Exclude<keyof AndroidBridge, 'getState'>>(
  method: K,
  ...args: Parameters<AndroidBridge[K]>
): void {
  try {
    // Called on the object itself: a method of a Java object loses it otherwise.
    const app = window.HLViewerApp as Record<string, (...a: unknown[]) => void> | undefined
    app?.[method]?.(...args)
  } catch (err) {
    console.warn(`HLViewerApp.${method} failed`, err)
  }
}

/** Whether the app has the method: an older one may not. */
export function canCall(method: keyof AndroidBridge): boolean {
  try {
    return typeof window.HLViewerApp?.[method] === 'function'
  } catch {
    return false
  }
}

export const androidApp = {
  setEnabled: (on: boolean) => call('setEnabled', on),
  requestNotifications: () => call('requestNotifications'),
  requestBackground: () => call('requestBackground'),
  openNotificationSettings: () => call('openNotificationSettings'),
  openServerSettings: () => call('openServerSettings'),
  openUnusedAppSettings: () => call('openUnusedAppSettings'),
  updateApp: () => call('updateApp'),
  alarmsSeen: (token: string) => call('alarmsSeen', token),
}

const oneOf = <T, D>(value: unknown, allowed: readonly T[], otherwise: D): T | D =>
  allowed.includes(value as T) ? (value as T) : otherwise

function parseUnseen(value: unknown): UnseenAlarms | null {
  if (!value || typeof value !== 'object') return null
  const { period, token } = value as Record<string, unknown>
  const known = oneOf(period, ['last', '24h', '3d'] as const, null)
  return known && typeof token === 'string' && token ? { period: known, token } : null
}

function parseUpdate(value: unknown): AppUpdate | null {
  if (!value || typeof value !== 'object') return null
  const { version, state, progress } = value as Record<string, unknown>
  const known = oneOf(state, ['available', 'downloading', 'ready', 'failed'] as const, null)
  if (!known || typeof version !== 'string' || !version) return null
  const percent = typeof progress === 'number' && progress >= 0 && progress <= 100
  return { version, state: known, progress: percent ? Math.round(progress) : null }
}

/**
 * The state out of the app's JSON, or null when it is not an object at all.
 * A field that is missing or strange falls back to the value that promises
 * nothing: notifications are not said to work unless the app says so.
 */
export function parseAndroidState(raw: unknown): AndroidState | null {
  let v: Record<string, unknown>
  try {
    v = JSON.parse(String(raw))
  } catch {
    return null
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const checked = typeof v.lastCheck === 'string' ? new Date(v.lastCheck) : null
  return {
    appVersion: typeof v.appVersion === 'string' ? v.appVersion : '',
    enabled: v.enabled === true,
    notifications: oneOf(v.notifications, ['granted', 'denied', 'not_asked'] as const, 'not_asked'),
    background: oneOf(v.background, ['allowed', 'restricted'] as const, 'restricted'),
    unusedPause: typeof v.unusedPause === 'boolean' ? v.unusedPause : null,
    lastCheck: checked && !isNaN(checked.getTime()) ? checked : null,
    lastCheckResult: oneOf(v.lastCheckResult, ['ok', 'no_contact', 'signed_out'] as const, null),
    unseen: parseUnseen(v.unseen),
    update: parseUpdate(v.update),
    serverUrl: typeof v.serverUrl === 'string' ? v.serverUrl : '',
    autostartHint: v.autostartHint === true,
  }
}

function readState(): AndroidState | null {
  try {
    return parseAndroidState(window.HLViewerApp?.getState?.())
  } catch {
    return null
  }
}

/** By numbers: 1.10 is newer than 1.9. Nothing is said of a version that has none. */
export function isOlderVersion(version: string, than: string): boolean {
  const parts = (v: string) => /\d+(\.\d+)*/.exec(v)?.[0].split('.').map(Number)
  const a = parts(version)
  const b = parts(than)
  if (!a || !b) return false
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0)
    if (difference) return difference < 0
  }
  return false
}

/** Asked of the app at this moment, not remembered. */
export const unseenAlarms = () => readState()?.unseen ?? null

/**
 * The state of the app, kept up to date while the screen is open: permissions
 * can be given and taken away in the phone's settings at any time.
 */
export function useAndroidApp() {
  const [state, setState] = useState(readState)
  /** How many times the app has reported: tells an answered request from an open one. */
  const [reports, setReports] = useState(0)
  const refresh = useCallback(() => setState(readState()), [])

  useEffect(() => {
    const onReport = () => {
      refresh()
      setReports((n) => n + 1)
    }
    window.addEventListener(ANDROID_STATE_EVENT, onReport)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener(ANDROID_STATE_EVENT, onReport)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [refresh])

  const setEnabled = useCallback(
    (on: boolean) => {
      androidApp.setEnabled(on)
      refresh()
    },
    [refresh],
  )
  return { inApp: isInAndroidApp(), state, reports, setEnabled }
}
