import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ANDROID_STATE_EVENT, androidApp, isOlderVersion, parseAndroidState, useAndroidApp } from './androidApp'

const STATE = {
  appVersion: '1.0',
  enabled: true,
  notifications: 'granted',
  background: 'allowed',
  unusedPause: true,
  lastCheck: '2026-12-25T14:21:00+02:00',
  lastCheckResult: 'ok',
  unseen: { period: '24h', token: '12' },
  update: { version: '1.1', state: 'downloading', progress: 40 },
  serverUrl: 'http://192.0.2.10:3001',
  autostartHint: false,
}
afterEach(() => {
  delete window.HLViewerApp
  vi.restoreAllMocks()
})

describe('the state of the app', () => {
  it('is read as the app writes it', () => {
    expect(parseAndroidState(JSON.stringify(STATE))).toEqual({
      ...STATE,
      lastCheck: new Date('2026-12-25T12:21:00Z'),
    })
  })

  it.each([undefined, '', '{', 'null', '[]', '"text"', '5'])('is unknown for %s', (raw) => {
    expect(parseAndroidState(raw)).toBeNull()
  })

  it('promises nothing where a field is missing or strange', () => {
    const odd = { enabled: 'yes', notifications: 'maybe', background: 1, unusedPause: 'yes', lastCheck: 'soon', lastCheckResult: 'x' }
    const nothing = {
      appVersion: '',
      enabled: false,
      notifications: 'not_asked',
      background: 'restricted',
      unusedPause: null,
      lastCheck: null,
      lastCheckResult: null,
      unseen: null,
      update: null,
      serverUrl: '',
      autostartHint: false,
    }
    expect(parseAndroidState('{}')).toEqual(nothing)
    expect(parseAndroidState(JSON.stringify(odd))).toEqual(nothing)
  })
})

describe('the unseen alarms', () => {
  it.each([
    undefined,
    null,
    'x',
    {},
    { period: '24h' },
    { period: '24h', token: '' },
    { period: '24h', token: 5 },
    { period: '7d', token: '5' },
  ])('are none for %j', (unseen) => {
    expect(parseAndroidState(JSON.stringify({ ...STATE, unseen }))!.unseen).toBeNull()
  })
})

describe('the update', () => {
  const read = (update: unknown) => parseAndroidState(JSON.stringify({ ...STATE, update }))!.update
  it.each([null, 'x', {}, { version: '1.1' }, { version: '', state: 'ready' }, { version: '1.1', state: 'odd' }])(
    'is none for %j',
    (update) => expect(read(update)).toBeNull(),
  )
  it.each([
    [41.6, 42],
    [101, null],
    ['40', null],
    [undefined, null],
  ])('progress %s is %s', (progress, percent) =>
    expect(read({ version: '1.1', state: 'downloading', progress })!.progress).toBe(percent),
  )
})

describe('the bridge', () => {
  it('does nothing in a browser', () => {
    expect(() => androidApp.alarmsSeen('1')).not.toThrow()
    const { result } = renderHook(useAndroidApp)
    expect(result.current).toMatchObject({ inApp: false, state: null })
  })

  it('survives an older app without the method and one that throws', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    window.HLViewerApp = {
      getState: () => {
        throw new Error('gone')
      },
      setEnabled: () => {
        throw new Error('gone')
      },
    }
    expect(() => androidApp.requestBackground()).not.toThrow()
    expect(() => androidApp.setEnabled(true)).not.toThrow()
    expect(renderHook(useAndroidApp).result.current).toMatchObject({ inApp: true, state: null })
  })

  it('calls the methods on the object itself, as Java objects need', () => {
    const app = {
      on: null as boolean | null,
      setEnabled(on: boolean) {
        this.on = on
      },
    }
    window.HLViewerApp = app
    androidApp.setEnabled(true)
    expect(app.on).toBe(true)
  })

  it('asks for the state again when the app reports a change', () => {
    let state = { ...STATE, notifications: 'not_asked' }
    window.HLViewerApp = { getState: () => JSON.stringify(state) }
    const { result } = renderHook(useAndroidApp)
    expect(result.current.state?.notifications).toBe('not_asked')
    state = { ...state, notifications: 'granted' }
    act(() => void window.dispatchEvent(new Event(ANDROID_STATE_EVENT)))
    expect(result.current.state?.notifications).toBe('granted')
    expect(result.current.reports).toBe(1)
  })
})

it.each([
  ['1.9', '1.10', true],
  ['1.10', '1.9', false],
  ['1.0', '1.0.0', false],
  ['1.0', '1.0.1', true],
  ['v1.2-debug', '1.2', false],
  ['', '1.2', false],
  ['1.2', 'x', false],
])('%s is older than %s: %s', (a, b, older) => expect(isOlderVersion(a, b)).toBe(older))
