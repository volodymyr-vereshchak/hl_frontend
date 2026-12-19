/** The phone chart at a real size: touching what is drawn reads just that. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { ArchiveRow } from '@/api/entities'
import type { GasPeriod, PeriodKind } from '@/domain/gasPeriod'
import { buildSlots, expectedDays, expectedHours, type Slot } from '@/domain/missingPeriods'
import { LanguageProvider } from '@/locales/LanguageContext'
import type { LineMeta } from '@/store/selectionStore'
import { browserStubs } from '@/test/fakeBackend'
import { ArchiveChart } from './ArchiveChart'
import { mobileColumns } from './columns'

vi.setConfig({ testTimeout: 30_000 })

const META: LineMeta = {
  kind: 'physical',
  name: 'Нитка 1',
  meter: false,
  is_high_pressure: false,
  pressure_unit: 'кгс/см²',
  dp_unit: 'кгс/м²',
}

beforeAll(() => {
  browserStubs()
  const rect = { x: 0, y: 0, left: 0, top: 0, width: 360, height: 260, right: 360, bottom: 260 }
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(rect as DOMRect)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private cb: ResizeObserverCallback
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb
      }
      observe() {
        this.cb([{ contentRect: rect } as ResizeObserverEntry], this as never)
      }
      unobserve() {}
      disconnect() {}
    },
  )
})
afterAll(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('hlviewer-language', 'uk')
  localStorage.setItem('hlv-m-chart-series-hourly', '["volume"]')
  localStorage.setItem('hlv-m-chart-series-daily', '["volume"]')
})
afterEach(cleanup)

const show = (slots: Slot[], kind: PeriodKind, period: GasPeriod) =>
  render(
    <MantineProvider>
      <LanguageProvider>
        <ArchiveChart
          slots={slots}
          kind={kind}
          period={period}
          meta={META}
          columns={mobileColumns(META, kind, (k) => k)}
          title="Нитка 1"
          full={false}
          onExpand={() => {}}
          onClose={() => {}}
        />
      </LanguageProvider>
    </MantineProvider>,
  )
const row = (period: string, volume: number) => ({ period, volume, pressure: 5 }) as ArchiveRow
const chart = () => screen.getByRole('img', { name: /^Графік/ })
const reading = () => {
  const head = document.querySelector('[aria-live="polite"]')!
  return `${head.textContent}|${head.nextElementSibling?.textContent}`.replace(/\s/g, ' ')
}
const cursor = () =>
  parseFloat(chart().querySelector<HTMLElement>(':scope > div:last-child')!.style.left)
const touch = (clientX: number, clientY: number) =>
  fireEvent.pointerDown(chart(), { clientX, clientY, pointerType: 'touch' })
/** Corners of the drawn line, in pixels. */
const drawn = () =>
  [
    ...chart()
      .querySelector('.recharts-line-curve')!
      .getAttribute('d')!
      .matchAll(/(-?[\d.]+),(-?[\d.]+)/g),
  ].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }))

it('a touch on the drawn spike of a thinned period reads it, with the cursor on it', () => {
  const period = { from: '2025-09-17', to: '2026-12-15' }
  const keys = expectedHours(period, '2026-12-16T06')
  const slots = buildSlots(
    keys.map((k, i) => row(`${k}:00:00`, i === 5000 ? 5000 : 100 + (i % 24))),
    [],
    'hourly',
  )
  show(slots, 'hourly', period)
  expect(screen.getByText(/намальовано лише піки та спади/)).toBeInTheDocument()

  const line = drawn()
  expect(line.length).toBeLessThan(1000)
  const tip = line.reduce((a, b) => (b.y < a.y ? b : a))
  touch(tip.x, tip.y)
  expect(reading()).toContain('5 000')
  expect(reading()).toContain(`${keys[5000].slice(11, 13)}:00`)
  expect(cursor()).toBeCloseTo(tip.x, 0)
})

it('a touch in a long hole says so, with the cursor under the finger', () => {
  const period = { from: '2026-11-01', to: '2026-11-30' }
  const days = expectedDays(period, '2026-12-16')
  const rows = days.filter((d) => d < '2026-11-06' || d > '2026-11-25').map((d) => row(d, 100))
  show(buildSlots(rows, days, 'daily'), 'daily', period)
  for (const x of [130, 180, 240]) {
    touch(x, 100)
    expect(reading()).toContain('немає даних')
    // Within half of a day's width.
    expect(Math.abs(cursor() - x)).toBeLessThan(6)
  }
})

it('a value with no neighbours is drawn as a dot, others are not', () => {
  const period = { from: '2026-11-01', to: '2026-11-10' }
  const days = expectedDays(period, '2026-12-16')
  const rows = ['2026-11-01', '2026-11-02', '2026-11-06', '2026-11-09', '2026-11-10']
  show(
    buildSlots(
      rows.map((d) => row(d, 100)),
      days,
      'daily',
    ),
    'daily',
    period,
  )
  expect(chart().querySelectorAll('circle')).toHaveLength(1)
})

it('a period of one day is a dot that can be read', () => {
  const period = { from: '2026-11-05', to: '2026-11-05' }
  show(buildSlots([row('2026-11-05', 123)], ['2026-11-05'], 'daily'), 'daily', period)
  const dot = chart().querySelector('circle')!
  expect(dot).not.toBeNull()
  touch(Number(dot.getAttribute('cx')), Number(dot.getAttribute('cy')))
  expect(reading()).toContain('05.11.2026')
  expect(reading()).toContain('123,00')
  expect(cursor()).toBeCloseTo(Number(dot.getAttribute('cx')), 0)
})
