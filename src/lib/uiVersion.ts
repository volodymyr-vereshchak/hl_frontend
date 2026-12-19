/**
 * Which of the two interfaces to open: the desktop one or `/m`.
 *
 * The decision is made from what the browser says the DEVICE is, never from
 * the window size or from touch support: a narrow window on a computer and a
 * laptop with a touch screen must both stay on the desktop interface.
 */
import { addDays, enterpriseDayWindow } from '@/domain/commercialDay'

/** The parts of `navigator` the detection reads. */
export interface DeviceInfo {
  userAgent: string
  /** Client hints. Chromium only, and only on https or localhost. */
  userAgentData?: { mobile?: boolean }
}

/**
 * A phone, as opposed to a computer or a tablet.
 *
 * Android puts "Mobile" into the user agent of phones and leaves it out on
 * tablets; iPadOS calls itself a Mac. A phone whose browser has "Desktop site"
 * turned on reports a computer, and is taken at its word.
 */
export function isPhone(nav: DeviceInfo = navigator as DeviceInfo): boolean {
  const hint = nav.userAgentData?.mobile
  if (typeof hint === 'boolean') return hint
  return /iPhone|iPod|Android.*\bMobile\b|Windows Phone/i.test(nav.userAgent)
}

const CHOICE_KEY = 'hlv-ui-version'
export type UiVersion = 'desktop' | 'mobile'

/** The interface picked on this device, or null when none was. */
export function uiChoice(): UiVersion | null {
  try {
    const v = localStorage.getItem(CHOICE_KEY)
    return v === 'desktop' || v === 'mobile' ? v : null
  } catch {
    return null
  }
}

export function rememberUiChoice(version: UiVersion): void {
  try {
    localStorage.setItem(CHOICE_KEY, version)
  } catch {
    // Storage is blocked: the choice holds until the next reload.
  }
}

export const isMobilePath = (pathname: string) => /^\/m(\/|$)/.test(pathname)

const LINK_MOMENT = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/

/** A real date, with an optional real time: '2026-02-31' or '25:00' is not one. */
function isLinkMoment(v: string | null): v is string {
  const m = v ? LINK_MOMENT.exec(v) : null
  if (!m || addDays(m[1], 0) !== m[1]) return false
  return m[2] == null || (Number(m[2]) < 24 && Number(m[3]) < 60 && Number(m[4] ?? 0) < 60)
}

const hasTime = (v: string) => v.length > 10

/**
 * The gas days of a link's period, or null when it has none that can be used.
 *
 * `oldHourly`: the old frontend's hourly link names a gas day by the two
 * calendar dates it spans — 07:00 of `fromDate` to 06:00 of `toDate` — so the
 * second date is the day after the last gas day.
 */
function linkDays(
  type: 'daily' | 'hourly',
  fromRaw: string | null,
  toRaw: string | null,
  oldHourly: boolean,
): { from: string; to: string } | null {
  if (!isLinkMoment(fromRaw) || !isLinkMoment(toRaw)) return null
  let [a, b] = fromRaw.slice(0, 10) <= toRaw.slice(0, 10) ? [fromRaw, toRaw] : [toRaw, fromRaw]
  if (oldHourly && !hasTime(a) && !hasTime(b) && b > a) b = addDays(b, -1)
  // A desktop link carries hours; the mobile one carries gas days.
  const days = enterpriseDayWindow(a, b, type)
  return days.from <= days.to ? days : { from: days.from, to: days.from }
}

function archiveLink(type: 'daily' | 'hourly', params: URLSearchParams, old: boolean): string {
  const qs = new URLSearchParams()
  const line = params.get('lineId')
  if (line && /^\d{1,9}$/.test(line)) qs.set('line', line)
  const days = linkDays(type, params.get('fromDate'), params.get('toDate'), old && type === 'hourly')
  if (days) {
    qs.set('from', days.from)
    qs.set('to', days.to)
  }
  const query = qs.toString()
  return `/m/archive/${type}${query ? `?${query}` : ''}`
}

/** The mobile screen that shows the same thing, or null where there is none. */
export function mobilePathFor(rawPathname: string, search = ''): string | null {
  const params = new URLSearchParams(search)
  // The router takes '/overview/' for '/overview', so the phone must as well.
  const pathname = rawPathname.length > 1 ? rawPathname.replace(/\/+$/, '') || '/' : rawPathname
  if (pathname === '/') {
    // The old frontend's addresses: everything was on '/', the screen a parameter.
    const legacy = params.get('archiveType')
    if (!legacy || legacy === 'overview') return '/m/overview'
    if (legacy !== 'daily' && legacy !== 'hourly') return null
    return archiveLink(legacy, params, true)
  }
  if (pathname === '/overview') return '/m/overview'
  const type = /^\/archive\/(daily|hourly)$/.exec(pathname)?.[1] as 'daily' | 'hourly' | undefined
  return type ? archiveLink(type, params, false) : null
}

/** The desktop screen that shows the same thing as a mobile one. */
export function desktopPathFor(pathname: string): string {
  return /^\/m\/archive\/(daily|hourly|sys|edit)$/.test(pathname) ? pathname.slice(2) : '/overview'
}

/**
 * Where a freshly opened page should go instead, or null to leave it alone.
 *
 * Only phones that did not ask for the full version are moved, and only from
 * screens that have a mobile counterpart: a link to a report still opens the
 * report.
 */
export function phoneEntryPath(
  pathname: string,
  search: string,
  phone: boolean,
  choice: UiVersion | null,
): string | null {
  if (!phone || choice === 'desktop' || isMobilePath(pathname)) return null
  return mobilePathFor(pathname, search)
}

/** Applies `phoneEntryPath` to the address bar. Runs before the router reads it. */
export function applyPhoneEntry(): void {
  const { pathname, search } = window.location
  const target = phoneEntryPath(pathname, search, isPhone(), uiChoice())
  if (target) window.history.replaceState(null, '', target)
}
