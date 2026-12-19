/**
 * Full screen on browsers that refuse, lack or delay it. The view must open
 * and close regardless, and closing it must be asked for once: each request is
 * one step back in the history.
 */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enterFullChart, exitFullChart, useFullChart } from './fullChart'

let element: Element | null = null
let landscape = false
const media = new Set<() => void>()
const lock = vi.fn<(o: string) => Promise<void>>()
const unlock = vi.fn()
const exit = vi.fn<() => Promise<void>>()

const define = (target: object, key: string, value: unknown) =>
  Object.defineProperty(target, key, { value, configurable: true, writable: true })
const request = (f: unknown) => define(document.documentElement, 'requestFullscreen', f)
const changed = () => document.dispatchEvent(new Event('fullscreenchange'))
const setFull = (on: boolean) => {
  element = on ? document.documentElement : null
  changed()
}
const turn = (to: boolean) =>
  act(() => {
    landscape = to
    media.forEach((f) => f())
  })
/** Lets the promises of the browser calls settle. */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 0)))

beforeEach(() => {
  element = null
  landscape = false
  media.clear()
  lock.mockReset().mockResolvedValue(undefined)
  unlock.mockReset()
  exit.mockReset().mockImplementation(async () => setFull(false))
  define(document, 'fullscreenEnabled', true)
  Object.defineProperty(document, 'fullscreenElement', { get: () => element, configurable: true })
  define(document, 'exitFullscreen', exit)
  define(screen, 'orientation', { lock, unlock })
  request(async () => setFull(true))
  define(window, 'matchMedia', () => ({
    get matches() {
      return landscape
    },
    addEventListener: (_: string, f: () => void) => media.add(f),
    removeEventListener: (_: string, f: () => void) => media.delete(f),
  }))
})
afterEach(() => {
  cleanup()
  exitFullChart()
})

function mount(full: boolean, busy = false) {
  const onOpen = vi.fn()
  const onClose = vi.fn()
  const hook = renderHook(({ on }) => useFullChart(on, onOpen, onClose, busy), {
    initialProps: { on: full },
  })
  return { ...hook, onOpen, onClose }
}

describe('entering', () => {
  it('locks landscape, and a refused lock still leaves a view that closes cleanly', async () => {
    lock.mockRejectedValue(new Error('NotSupportedError'))
    const view = mount(true)
    enterFullChart()
    await settle()
    expect(lock).toHaveBeenCalledWith('landscape')
    expect(view.onClose).not.toHaveBeenCalled()
    view.rerender({ on: false })
    await settle()
    expect(exit).toHaveBeenCalledTimes(1)
    expect(element).toBeNull()
  })

  const unlockThrows = () => {
    throw new Error('not locked')
  }
  it.each([
    ['is disabled', () => define(document, 'fullscreenEnabled', false)],
    ['is missing', () => request(undefined)],
    ['is refused', () => request(() => Promise.reject(new TypeError('Permissions check failed')))],
    ['has no orientation to lock', () => define(screen, 'orientation', undefined)],
    ['cannot lock', () => define(screen, 'orientation', {})],
    ['cannot unlock', () => define(screen, 'orientation', { lock, unlock: unlockThrows })],
  ])('does not break the view when full screen %s', async (_name, prepare) => {
    prepare()
    const view = mount(true)
    expect(() => enterFullChart()).not.toThrow()
    await settle()
    expect(() => view.rerender({ on: false })).not.toThrow()
    await settle()
    expect(element).toBeNull()
  })

  // The button opens the view after this call, so an exception would leave the
  // tap without any effect at all.
  it('does not throw when requestFullscreen throws at once', () => {
    request(() => {
      throw new TypeError('refused')
    })
    expect(() => enterFullChart()).not.toThrow()
  })

  it('does not throw when requestFullscreen returns no promise, as in older browsers', () => {
    request(() => undefined)
    expect(() => enterFullChart()).not.toThrow()
  })

  it('that finishes after the view was closed does not leave the page in full screen', async () => {
    let grant = () => {}
    request(
      () =>
        new Promise<void>((resolve) => {
          grant = () => {
            setFull(true)
            resolve()
          }
        }),
    )
    const view = mount(false)
    enterFullChart()
    view.rerender({ on: true })
    view.rerender({ on: false })
    grant()
    await settle()
    expect(element).toBeNull()
  })
})

describe('leaving', () => {
  it('by the browser closes the view once', async () => {
    const view = mount(true)
    enterFullChart()
    await settle()
    act(() => setFull(false))
    act(() => void changed())
    expect(view.onClose).toHaveBeenCalledTimes(1)
  })

  it('by the view does not ask to close again when the browser reports it', async () => {
    const view = mount(true)
    enterFullChart()
    await settle()
    view.rerender({ on: false })
    await settle()
    turn(false)
    expect(view.onClose).not.toHaveBeenCalled()
  })

  it('by unmounting gives the page back', async () => {
    const view = mount(true)
    enterFullChart()
    await settle()
    view.unmount()
    await settle()
    expect(exit).toHaveBeenCalledTimes(1)
    expect(unlock).toHaveBeenCalled()
    expect(media.size).toBe(0)
  })

  it('of a full screen the view did not ask for is none of its business', () => {
    const view = mount(true)
    act(() => setFull(true))
    act(() => setFull(false))
    expect(view.onClose).not.toHaveBeenCalled()
  })
})

describe('turning the phone', () => {
  it('leaves another open sheet alone', () => {
    const view = mount(false, true)
    turn(true)
    expect(view.onOpen).not.toHaveBeenCalled()
  })

  it('is not mistaken for the keyboard, which also makes the page wide', () => {
    define(screen, 'orientation', { type: 'portrait-primary' })
    const view = mount(false)
    turn(true)
    expect(view.onOpen).not.toHaveBeenCalled()
  })

  it('opens a closed view and closes an open one, and nothing else', () => {
    const view = mount(false)
    turn(true)
    expect(view.onOpen.mock.calls).toEqual([[true]])
    view.rerender({ on: true })
    turn(true)
    expect(view.onOpen).toHaveBeenCalledTimes(1)
    turn(false)
    expect(view.onClose).toHaveBeenCalledTimes(1)
    view.rerender({ on: false })
    turn(false)
    expect(view.onClose).toHaveBeenCalledTimes(1)
  })
})
