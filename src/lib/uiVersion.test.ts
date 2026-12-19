import { beforeEach, describe, expect, it } from 'vitest'
import {
  applyPhoneEntry,
  desktopPathFor,
  isMobilePath,
  isPhone,
  mobilePathFor,
  phoneEntryPath,
  rememberUiChoice,
  uiChoice,
} from './uiVersion'

const UA = {
  androidPhone:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  androidWebView:
    'Mozilla/5.0 (Linux; Android 13; SM-A546B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0',
  androidTablet:
    'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  androidDesktopSite:
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  windows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0',
}

describe('isPhone', () => {
  it.each(['androidPhone', 'androidWebView', 'androidFirefox', 'iphone'] as const)(
    'recognises %s',
    (k) => expect(isPhone({ userAgent: UA[k] })).toBe(true),
  )

  it.each(['androidTablet', 'androidDesktopSite', 'ipad', 'windows'] as const)(
    'leaves %s on the desktop interface',
    (k) => expect(isPhone({ userAgent: UA[k] })).toBe(false),
  )

  it('trusts the client hint where the browser gives one', () => {
    expect(isPhone({ userAgent: UA.windows, userAgentData: { mobile: false } })).toBe(false)
    expect(isPhone({ userAgent: UA.androidPhone, userAgentData: { mobile: true } })).toBe(true)
  })

  it('ignores a narrow window and a touch screen', () => {
    const laptop = { userAgent: UA.windows, maxTouchPoints: 10 }
    const width = window.innerWidth
    window.innerWidth = 360
    expect(isPhone(laptop)).toBe(false)
    window.innerWidth = width
  })
})

describe('phoneEntryPath', () => {
  const phone = (path: string, search = '') => phoneEntryPath(path, search, true, null)

  it('opens the mobile overview on a phone', () => {
    expect(phone('/')).toBe('/m/overview')
    expect(phone('/overview')).toBe('/m/overview')
  })

  it('never moves a computer', () => {
    for (const path of ['/', '/overview', '/archive/daily', '/m/overview'])
      expect(phoneEntryPath(path, '', false, null)).toBeNull()
    expect(phoneEntryPath('/', '?archiveType=hourly', false, 'mobile')).toBeNull()
  })

  it('respects the full version once it was chosen', () => {
    expect(phoneEntryPath('/', '', true, 'desktop')).toBeNull()
    expect(phoneEntryPath('/', '', true, 'mobile')).toBe('/m/overview')
  })

  it('leaves screens without a mobile counterpart alone', () => {
    expect(phone('/reports/accidents')).toBeNull()
    expect(phone('/archive/sys')).toBeNull()
    expect(phone('/', '?archiveType=grs-trends')).toBeNull()
  })

  it('does not loop on a mobile path', () => {
    expect(phone('/m')).toBeNull()
    expect(phone('/m/archive/daily')).toBeNull()
  })
})

describe('path mapping', () => {
  it('carries the line of a legacy link', () => {
    expect(mobilePathFor('/', '?archiveType=daily&lineId=12')).toBe('/m/archive/daily?line=12')
  })

  it('turns the hours of a desktop link into gas days', () => {
    // 07:00 of the 1st to 06:00 of the 2nd is one gas day, the 1st.
    const qs = new URLSearchParams({
      fromDate: '2026-12-01 07:00:00',
      toDate: '2026-12-02 06:00:00',
      filter: '1',
    })
    expect(mobilePathFor('/archive/hourly', `?${qs}`)).toBe(
      '/m/archive/hourly?from=2026-12-01&to=2026-12-01',
    )
  })

  it('goes back to the matching desktop screen', () => {
    expect(desktopPathFor('/m/archive/hourly')).toBe('/archive/hourly')
    expect(desktopPathFor('/m/archive/sys')).toBe('/archive/sys')
    expect(desktopPathFor('/m/overview')).toBe('/overview')
    expect(desktopPathFor('/m')).toBe('/overview')
  })

  it('tells /m from paths that merely start with the letter', () => {
    expect(isMobilePath('/m')).toBe(true)
    expect(isMobilePath('/m/overview')).toBe(true)
    expect(isMobilePath('/metrics')).toBe(false)
  })
})

describe('the remembered choice', () => {
  beforeEach(() => localStorage.clear())

  it('survives in storage and can be switched back', () => {
    expect(uiChoice()).toBeNull()
    rememberUiChoice('desktop')
    expect(uiChoice()).toBe('desktop')
    rememberUiChoice('mobile')
    expect(uiChoice()).toBe('mobile')
  })

  it('ignores a value it does not know', () => {
    localStorage.setItem('hlv-ui-version', 'watch')
    expect(uiChoice()).toBeNull()
  })

  it('does not touch the address of a computer', () => {
    window.history.replaceState(null, '', '/archive/daily?fromDate=2026-12-01&toDate=2026-12-02')
    applyPhoneEntry()
    expect(window.location.pathname).toBe('/archive/daily')
    window.history.replaceState(null, '', '/')
  })
})
