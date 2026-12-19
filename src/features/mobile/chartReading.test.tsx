/**
 * The phone chart drawn at a real size: what a finger reads must be the value
 * of the archive, and the series must be the desktop's.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ArchiveRow } from '@/api/entities'
import type { GasPeriod, PeriodKind } from '@/domain/gasPeriod'
import { buildSlots, expectedDays, expectedHours, type Slot } from '@/domain/missingPeriods'
import { ArchiveChart as DesktopChart } from '@/features/archive/ArchiveChart'
import { LanguageProvider } from '@/locales/LanguageContext'
import type { LineMeta } from '@/store/selectionStore'
import { browserStubs } from '@/test/fakeBackend'
import { ArchiveChart } from './ArchiveChart'
import { mobileColumns } from './columns'
import { fullDay, hourText, nf } from './format'

vi.setConfig({ testTimeout: 30_000 })

const W = 360
const H = 260
const LOW: LineMeta = {
  kind: 'physical',
  name: 'Нитка 1',
  meter: false,
  is_high_pressure: false,
  pressure_unit: 'кгс/см²',
  dp_unit: 'кгс/м²',
}

beforeAll(() => {
  browserStubs()
  // jsdom has no layout: every element is a phone's width here.
  const rect = { x: 0, y: 0, left: 0, top: 0, width: W, height: H, right: W, bottom: H }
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
})

const wrap = (node: React.ReactNode) =>
  render(
    <MantineProvider>
      <LanguageProvider>{node}</LanguageProvider>
    </MantineProvider>,
  )

const phone = (slots: Slot[], kind: PeriodKind, period: GasPeriod, meta = LOW) =>
  wrap(
    <ArchiveChart
      slots={slots}
      kind={kind}
      period={period}
      meta={meta}
      columns={mobileColumns(meta, kind, (k) => k)}
      title="Нитка 1"
      full={false}
      sheetOpen={false}
      onExpand={() => {}}
      onClose={() => {}}
    />,
  )

const plain = (x: string | null | undefined) => (x ?? '').replace(/\s/g, ' ')
const chart = () => screen.getByRole('img', { name: /^Графік/ })
/** 'moment|values', as written above the plot. */
const reading = () => {
  const head = document.querySelector('[aria-live="polite"]')!
  return `${plain(head.textContent)}|${plain(head.nextElementSibling?.textContent)}`
}
const touch = (clientX: number, clientY = H / 2) =>
  fireEvent.pointerDown(chart(), { clientX, clientY, pointerType: 'touch' })
/** The different readings along the chart, at the given heights of the finger. */
const sweep = (...heights: number[]) => {
  const out = new Set<string>()
  for (const y of heights.length ? heights : [H / 2])
    for (let x = 0; x <= W; x++) {
      touch(x, y)
      out.add(reading())
    }
  return [...out]
}

const row = (period: string, volume: number, pressure = 5) =>
  ({ period, volume, pressure }) as ArchiveRow
const MONTH = { from: '2026-11-01', to: '2026-11-30' }
const HALF_YEAR = { from: '2026-05-01', to: '2026-11-30' }
const halfYear = (volume: (i: number) => number) =>
  buildSlots(
    expectedHours(HALF_YEAR, '2026-12-01T06').map((k, i) => row(`${k}:00:00`, volume(i))),
    [],
    'hourly',
  )

describe('the reading', () => {
  it('is the exact value of every day of a month, each within reach', () => {
    const rows = expectedDays(MONTH, '2026-12-16').map((d, i) => row(d, 100.126 + i, 5 + i / 100))
    phone(buildSlots(rows, [], 'daily'), 'daily', MONTH)
    const seen = sweep()
    expect(seen).toHaveLength(30)
    for (const r of rows) {
      const hit = seen.find((x) => x.startsWith(fullDay(String(r.period))))
      expect(hit).toContain(nf(r.volume, 2))
      expect(hit).toContain(nf(r.pressure, 2))
    }
  })

  it('of a thinned period is the value of the hour it names, never an average', () => {
    const slots = halfYear((i) => 100 + (i % 613))
    const byMoment = new Map(
      slots.map((x) => [`${fullDay(x.key)} ${hourText(x.key)}`, Number(x.row!.volume)]),
    )
    phone(slots, 'hourly', HALF_YEAR)
    const seen = sweep(10, 120, 230)
    expect(seen.length).toBeGreaterThan(100)
    for (const text of seen) {
      const [moment, values] = text.split('|')
      expect(byMoment.has(moment)).toBe(true)
      expect(values.startsWith(nf(byMoment.get(moment), 2))).toBe(true)
    }
  })

  // The line shows the peak of every stretch; a finger on it has to be able to
  // learn its value and its hour.
  it('of a thinned period can reach the peak the line shows', () => {
    phone(
      halfYear((i) => (i === 2510 ? 987 : 100)),
      'hourly',
      HALF_YEAR,
    )
    expect(sweep(12).filter((x) => x.includes('987,00'))).not.toEqual([])
  })

  it('says «no data» anywhere in a long hole, not the value after it', () => {
    const days = expectedDays(MONTH, '2026-12-16')
    const rows = days.filter((d) => d < '2026-11-06' || d > '2026-11-25').map((d) => row(d, 100))
    phone(buildSlots(rows, days, 'daily'), 'daily', MONTH)
    const read = sweep()
    expect(read.some((x) => x.startsWith('05.11.2026'))).toBe(true)
    // 21.11 is five days, about fifty pixels, from the nearest data.
    const left = 42
    const width = W - left - 36 - 4
    touch(left + (20 / 29) * width)
    expect(reading()).toContain('немає даних')
  })
})

describe('the series', () => {
  const period = { from: '2026-11-01', to: '2026-11-05' }
  const rows = expectedDays(period, '2026-12-16').map((d, i) => row(d, 100 + i))
  const toggles = () => screen.getAllByRole('button').filter((b) => b.hasAttribute('aria-pressed'))
  const pressed = () =>
    toggles()
      .filter((b) => b.getAttribute('aria-pressed') === 'true')
      .map((b) => plain(b.textContent))
  const strokes = (root: HTMLElement) =>
    [...root.querySelectorAll('.recharts-line-curve')].map((x) => x.getAttribute('stroke')).sort()

  it.each([
    ['an orifice line', LOW],
    ['a meter', { ...LOW, meter: true }],
    ['a high-pressure line', { ...LOW, is_high_pressure: true }],
    ['a ДПД line', { kind: 'dpd', name: 'ДПД', pressure_unit: 'МПа' } as LineMeta],
    ['a virtual line', { kind: 'virtual', name: 'Кільце' } as LineMeta],
  ])('of %s have the desktop names and colours', (_name, meta) => {
    const full = rows.map((r) => ({ ...r, w_volume_dp: 4, output_pressure: 3, temperature: 2 }))
    const desktop = wrap(<DesktopChart rows={full} type="daily" meta={meta} />)
    const colours = strokes(desktop.container)
    const text = plain(desktop.container.textContent)
    desktop.unmount()
    expect(colours.length).toBeGreaterThan(0)

    phone(buildSlots(full, [], 'daily'), 'daily', period, meta)
    for (const chip of toggles()) {
      expect(text).toContain(plain(chip.textContent))
      if (chip.getAttribute('aria-pressed') === 'false') fireEvent.click(chip)
    }
    expect(strokes(chart())).toEqual(colours)
  })

  it('keep at least one line on, and remember the choice', () => {
    const view = phone(buildSlots(rows, [], 'daily'), 'daily', period)
    expect(pressed()).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: /^Тиск, / }))
    const left = pressed()
    expect(left).toHaveLength(1)
    fireEvent.click(toggles().find((b) => plain(b.textContent) === left[0])!)
    expect(pressed()).toEqual(left)
    view.unmount()
    phone(buildSlots(rows, [], 'daily'), 'daily', period)
    expect(pressed()).toEqual(left)
  })
})
