/** Full screen answered late, and layouts that only look like a turned phone. */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { enterFullChart, exitFullChart, useFullChart } from './fullChart'

let element: Element | null
let landscape: boolean
let grant: () => void
let locked: () => void
const media = new Set<() => void>()
const lock = vi.fn()
const unlock = vi.fn()
const exit = vi.fn(async () => {
  element = null
})
const define = (target: object, key: string, value: unknown) =>
  Object.defineProperty(target, key, { value, configurable: true, writable: true })
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 0)))
const layout = (to: boolean) =>
  act(() => {
    landscape = to
    media.forEach((f) => f())
  })

beforeEach(() => {
  element = null
  landscape = false
  media.clear()
  lock.mockReset().mockImplementation(() => new Promise<void>((r) => (locked = r)))
  unlock.mockReset()
  exit.mockClear()
  define(document, 'fullscreenEnabled', true)
  Object.defineProperty(document, 'fullscreenElement', { get: () => element, configurable: true })
  define(document, 'exitFullscreen', exit)
  define(screen, 'orientation', { lock, unlock, type: 'portrait-primary' })
  define(
    document.documentElement,
    'requestFullscreen',
    () =>
      new Promise<void>((resolve) => {
        grant = () => {
          element = document.documentElement
          resolve()
        }
      }),
  )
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
  document.body.innerHTML = ''
})

it('a view closed before full screen was granted leaves neither it nor the lock', async () => {
  enterFullChart()
  exitFullChart()
  grant()
  await settle()
  expect(element).toBeNull()
  expect(lock).not.toHaveBeenCalled()
})

it('a view closed while the orientation was being locked is unlocked after it', async () => {
  enterFullChart()
  grant()
  await settle()
  expect(lock).toHaveBeenCalledTimes(1)
  exitFullChart()
  unlock.mockClear()
  locked()
  await settle()
  expect(unlock).toHaveBeenCalled()
  expect(element).toBeNull()
})

it('the on-screen keyboard is not a turned phone, with or without the screen saying so', () => {
  const onOpen = vi.fn()
  renderHook(() => useFullChart(false, onOpen, vi.fn(), false))
  layout(true)
  expect(onOpen).not.toHaveBeenCalled()

  define(screen, 'orientation', undefined)
  const field = document.body.appendChild(document.createElement('input'))
  field.focus()
  layout(true)
  expect(onOpen).not.toHaveBeenCalled()
  field.blur()
  layout(true)
  expect(onOpen).toHaveBeenCalledTimes(1)
})

it('a turned phone opens the view, unless another sheet is open', () => {
  define(screen, 'orientation', { lock, unlock, type: 'landscape-primary' })
  const onOpen = vi.fn()
  const hook = renderHook(({ busy }) => useFullChart(false, onOpen, vi.fn(), busy), {
    initialProps: { busy: true },
  })
  layout(true)
  expect(onOpen).not.toHaveBeenCalled()
  hook.rerender({ busy: false })
  layout(true)
  expect(onOpen).toHaveBeenCalledTimes(1)
})
