import { useEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useComputedColorScheme } from '@mantine/core'
import { useLocalStorage } from '@mantine/hooks'
import { IconArrowsMaximize, IconDatabaseOff, IconX } from '@tabler/icons-react'
import {
  CartesianGrid,
  type DotItemDotProps,
  Line,
  LineChart,
  ResponsiveContainer,
  usePlotArea,
  useYAxisScale,
  XAxis,
  YAxis,
} from 'recharts'
import { useMeasuredWidth } from '@/components/useMeasuredHeight'
import { lonePoints, slotAtTouch, thinSlots } from '@/domain/chartThinning'
import type { GasPeriod, PeriodKind } from '@/domain/gasPeriod'
import { gasDayOfHour, type Slot } from '@/domain/missingPeriods'
import { getContractHour } from '@/domain/commercialDay'
import { chartColors, getSeries, type Series } from '@/features/archive/chartSeries'
import { useLanguage } from '@/locales/LanguageContext'
import type { LineMeta } from '@/store/selectionStore'
import { axisLabels } from './axisLabels'
import type { MobileColumn } from './columns'
import { cx, dayMonth, fullDay, hourText, nf, rangeLabel, spansYears, yearDay } from './format'
import { enterFullChart, exitFullChart, useFullChart } from './fullChart'
import s from './mobile.module.css'

/** Series on until the reader chooses otherwise: the two people read first. */
const DEFAULT_ON = ['volume', 'pressure']
/** Room of one label under the axis, by its shape. */
const LABEL_W = { hour: 44, day: 48, year: 62 }

interface Plot {
  x: number
  width: number
}
/** A value of an axis to its height in the chart, in pixels. */
type ToPx = (value: number) => number | undefined
type Scales = Partial<Record<Series['axis'], ToPx>>

/** Keeps the scale of an axis at hand for reading a finger's height. */
function ScaleReporter({ axis, scales }: { axis: Series['axis']; scales: RefObject<Scales> }) {
  const scale = useYAxisScale(axis)
  useEffect(() => {
    scales.current[axis] = scale as ToPx | undefined
  }, [axis, scale, scales])
  return null
}

/** Tells the panel where recharts put the plot, for reading a finger's position. */
function PlotReporter({ onPlot }: { onPlot: (plot: Plot) => void }) {
  const area = usePlotArea()
  const x = area?.x ?? 0
  const width = area?.width ?? 0
  useEffect(() => {
    if (width > 0) onPlot({ x, width })
  }, [x, width, onPlot])
  return null
}

interface ChartProps {
  slots: Slot[]
  kind: PeriodKind
  period: GasPeriod
  visible: Series[]
  columns: MobileColumn[]
  /** Fills its box (full screen) instead of a fixed height. */
  fill?: boolean
}

/** The reading, the plot and the finger: the part drawn in both sizes. */
function ChartBody({ slots, kind, period, visible, columns, fill }: ChartProps) {
  const { t } = useLanguage()
  const dark = useComputedColorScheme('dark') === 'dark'
  const { grid, gridStrong, axis } = chartColors(dark)
  const boxRef = useRef<HTMLDivElement>(null)
  const width = useMeasuredWidth(boxRef)
  const [plot, setPlot] = useState<Plot | null>(null)
  /** The slot under the finger; null until the chart is touched. */
  const [hit, setHit] = useState<number | null>(null)

  const scales = useRef<Scales>({})

  // Only the series shown: the points kept are their peaks and dips.
  const keys = useMemo(() => visible.map((x) => x.key), [visible])
  // Buckets of about two pixels: thinner gains nothing visible.
  const maxBuckets = Math.max(60, Math.floor((width || 360) / 2))
  const { points, bucket } = useMemo(
    () => thinSlots(slots, keys, maxBuckets),
    [slots, keys, maxBuckets],
  )

  const hourly = kind === 'hourly'
  const years = spansYears(period)
  const n = slots.length
  const plotW = plot?.width ?? Math.max(0, width - 90)
  const shortHours = hourly && n <= 50
  const tickText = (i: number) => {
    const key = slots[Math.round(i)]?.key
    if (!key) return ''
    if (shortHours) return hourText(key)
    // Hours of several days are marked where each gas day starts: the date
    // under a tick is the gas day that begins there.
    const day = hourly ? gasDayOfHour(key) : key
    return years ? yearDay(day) : dayMonth(day)
  }
  const labelW = shortHours ? LABEL_W.hour : years ? LABEL_W.year : LABEL_W.day
  const count = Math.max(2, Math.floor(plotW / labelW))
  const ticks = useMemo(() => {
    const ticks: number[] = []
    if (!hourly || shortHours) {
      // Evenly from the first slot to the last, as many as the width fits.
      const gaps = Math.min(count - 1, n - 1)
      for (let i = 0; i <= gaps; i++) ticks.push(gaps ? Math.round(((n - 1) * i) / gaps) : 0)
      return ticks
    }
    const starts: number[] = []
    const first = `T${String(getContractHour()).padStart(2, '0')}`
    slots.forEach((x, i) => x.key.slice(10, 13) === first && starts.push(i))
    const stride = Math.max(1, Math.ceil(starts.length / count))
    for (let i = 0; i < starts.length; i += stride) ticks.push(starts[i])
    return ticks
  }, [slots, hourly, shortHours, count, n])
  // Slots at the two ends of the plot; a single one stands in the middle.
  const x0 = n > 1 ? 0 : -1
  const x1 = n > 1 ? n - 1 : 1

  const hasLeft = visible.some((x) => x.axis === 'left')
  const hasRight = hasLeft && visible.some((x) => x.axis === 'right')
  const axisOf = (x: Series) => (hasRight ? x.axis : 'left')

  // The reading: the slot touched, or the newest one with data.
  let current = hit
  if (current == null) {
    current = n - 1
    while (current > 0 && !slots[current].row) current--
  }
  const slot = slots[current]
  const digits = (key: string, v: number) =>
    Math.abs(v) >= 1000 ? 0 : (columns.find((c) => c.key === key)?.digits ?? 2)
  const num = (v: unknown) => (v == null || v === '' ? null : Number(v))

  const [left, right] = useMemo(() => {
    const on = (side: Series['axis']) =>
      visible.filter((x) => !hasRight || x.axis === side).map((x) => x.key)
    return [
      axisLabels(points, on('left'), { thousands: t('mThousandsShort'), minWidth: 42 }),
      hasRight ? axisLabels(points, on('right'), { minWidth: 36 }) : null,
    ]
  }, [points, visible, hasRight, t])

  // Drawn once per data, size and series: a finger moving over it changes only
  // the cursor and the reading, and redrawing hundreds of points on every move
  // is what made a phone stutter.
  const plotted = useMemo(
    () =>
      width > 0 && n > 0 ? (
        <ResponsiveContainer width="100%" height={fill ? '100%' : 260}>
          <LineChart
            data={points}
            margin={{ top: 8, right: 4, bottom: 0, left: 0 }}
            // Its focus ring would frame the plot after every tap; the reading
            // above is what tells the values.
            accessibilityLayer={false}
          >
            <PlotReporter onPlot={setPlot} />
            <ScaleReporter axis="left" scales={scales} />
            <ScaleReporter axis="right" scales={scales} />
            <CartesianGrid stroke={grid} strokeDasharray="3 3" />
            <XAxis
              dataKey="x"
              type="number"
              domain={[x0, x1]}
              ticks={ticks}
              tickFormatter={tickText}
              tick={{ fontSize: 10, fill: axis }}
              stroke={gridStrong}
              height={22}
            />
            <YAxis
              yAxisId="left"
              width={left?.width ?? 42}
              tick={{ fontSize: 10, fill: axis }}
              stroke={gridStrong}
              ticks={left?.ticks}
              tickFormatter={left?.text}
              domain={['auto', 'auto']}
            />
            {hasRight && (
              <YAxis
                yAxisId="right"
                orientation="right"
                width={right?.width ?? 36}
                tick={{ fontSize: 10, fill: axis }}
                stroke={gridStrong}
                ticks={right?.ticks}
                tickFormatter={right?.text}
                domain={['auto', 'auto']}
              />
            )}
            {visible.map((x) => {
              const lone = lonePoints(points, x.key)
              return (
                <Line
                  key={x.key}
                  yAxisId={axisOf(x)}
                  type="linear"
                  dataKey={x.key}
                  name={x.label}
                  stroke={x.color}
                  strokeWidth={1.6}
                  // A value between two holes has no line to belong to.
                  dot={
                    lone.size > 0 &&
                    (({ index, cx: dotX, cy: dotY }: DotItemDotProps) =>
                      lone.has(index) ? (
                        <circle
                          key={index}
                          cx={dotX}
                          cy={dotY}
                          r={2.5}
                          fill={x.color}
                          stroke="none"
                        />
                      ) : (
                        <g key={index} />
                      ))
                  }
                  activeDot={false}
                  // A hole stays a hole: never a line across missing hours.
                  connectNulls={false}
                  isAnimationActive={false}
                />
              )
            })}
          </LineChart>
        </ResponsiveContainer>
      ) : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      width,
      n,
      fill,
      points,
      visible,
      hasRight,
      grid,
      gridStrong,
      axis,
      ticks,
      left,
      right,
      shortHours,
      years,
      t,
    ],
  )

  const read = (e: PointerEvent<HTMLDivElement>) => {
    // A mouse reads while dragging, like a finger.
    if (e.type === 'pointermove' && e.pointerType === 'mouse' && !e.buttons) return
    if (!plot || n < 1) return
    const box = e.currentTarget.getBoundingClientRect()
    const slotPx = plot.width / (x1 - x0)
    setHit(
      slotAtTouch({
        slots,
        points,
        thinned: bucket > 1,
        x: x0 + (e.clientX - box.left - plot.x) / slotPx,
        y: e.clientY - box.top,
        slotPx,
        lines: visible.map((x) => ({
          key: x.key,
          toPx: (v) => scales.current[axisOf(x)]?.(v),
        })),
      }),
    )
  }

  return (
    <>
      <div className={s.reading} aria-live="polite">
        <span className={cx(s.num, s.sm, s.dim)}>
          {slot && fullDay(slot.key)}
          {slot && hourly && ` ${hourText(slot.key)}`}
        </span>
        {slot && !slot.row && (
          <span className={cx(s.tag, s.tagAmber)}>
            <IconDatabaseOff size={12} />
            {t('mNoDataGap')}
          </span>
        )}
      </div>
      {/* Always there, so the chart does not jump when a hole is read. */}
      <div className={s.readingValues}>
        {slot?.row &&
          visible.map((x) => {
            const v = num(slot.row?.[x.key])
            return (
              <span key={x.key} className={s.readingValue}>
                <i style={{ background: x.color }} />
                <span className={cx(s.num, s.bold)}>
                  {v == null || !isFinite(v) ? '—' : nf(v, digits(x.key, v))}
                </span>
                <span className={cx(s.xs, s.dim)}>{x.label}</span>
              </span>
            )
          })}
      </div>
      <div
        ref={boxRef}
        className={cx(s.lineChart, fill && s.lineChartFill)}
        onPointerDown={read}
        onPointerMove={read}
        role="img"
        aria-label={`${t('chart')}: ${visible.map((x) => x.label).join(', ')}`}
      >
        {plotted}
        {hit != null && plot && (
          <div
            className={s.cursor}
            style={{ left: plot.x + ((hit - x0) / (x1 - x0)) * plot.width }}
            aria-hidden="true"
          />
        )}
      </div>
      {bucket > 1 && <div className={cx(s.xs, s.dim, s.chartNote)}>{t('mChartThinned')}</div>}
    </>
  )
}

/** Toggles of the series, in their colours. */
function SeriesChips({
  series,
  on,
  onToggle,
}: {
  series: Series[]
  on: Set<string>
  onToggle: (key: string) => void
}) {
  return (
    <div className={cx(s.chips, s.seriesChips)}>
      {series.map((x) => {
        const active = on.has(x.key)
        return (
          <button
            key={x.key}
            type="button"
            className={cx(s.chip, active && s.chipOn)}
            aria-pressed={active}
            onClick={() => onToggle(x.key)}
          >
            <span
              style={
                active
                  ? { borderColor: x.color, color: 'inherit', background: 'transparent' }
                  : undefined
              }
            >
              <i
                className={s.swatch}
                style={{ background: active ? x.color : 'transparent', borderColor: x.color }}
              />
              {x.label}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/**
 * The archive as lines, like the desktop chart: the same series, colours and
 * axes (see `chartSeries`), over the whole period whatever page the table is
 * on. «Розгорнути» shows it on the whole screen.
 */
export function ArchiveChart({
  slots,
  kind,
  period,
  meta,
  columns,
  title,
  full,
  sheetOpen = false,
  onExpand,
  onClose,
}: {
  slots: Slot[]
  kind: PeriodKind
  period: GasPeriod
  meta: LineMeta
  columns: MobileColumn[]
  title: string
  /** The full-screen view is open (a history entry of its own). */
  full: boolean
  /** Another sheet is open: turning the phone must not replace it. */
  sheetOpen?: boolean
  /** `auto`: opened by turning the phone, not by the button. */
  onExpand: (auto: boolean) => void
  onClose: () => void
}) {
  const { t } = useLanguage()
  const pressureUnit = columns.find((c) => c.key === 'pressure')?.unit
  const series = useMemo(
    () => getSeries(kind, pressureUnit ? { ...meta, pressure_unit: pressureUnit } : meta, t),
    [kind, meta, pressureUnit, t],
  )
  const [stored, setStored] = useLocalStorage<string[]>({
    key: `hlv-m-chart-series-${kind}`,
    defaultValue: DEFAULT_ON,
    getInitialValueInEffect: false,
  })
  // Keys of another kind of line mean nothing here; with none left, volume.
  const known = stored.filter((k) => series.some((x) => x.key === k))
  const shown = (known.length ? known : [series[0]?.key]).join()
  const on = new Set(shown.split(','))
  // The same array while the choice is the same: the plot is redrawn for a new one.
  const visible = useMemo(
    () => series.filter((x) => shown.split(',').includes(x.key)),
    [series, shown],
  )
  const toggle = (key: string) =>
    setStored(on.has(key) ? [...on].filter((k) => k !== key) : [...on, key])

  useFullChart(full, onExpand, onClose, sheetOpen)

  const body = (fill: boolean) => (
    <ChartBody
      slots={slots}
      kind={kind}
      period={period}
      visible={visible}
      columns={columns}
      fill={fill}
    />
  )

  return (
    <>
      <SeriesChips series={series} on={on} onToggle={toggle} />
      <div className={s.card} style={{ marginTop: 6 }}>
        {!full && body(false)}
        <button
          type="button"
          className={cx(s.btn, s.expand)}
          onClick={() => {
            // Inside the tap: a browser grants full screen to nothing else.
            enterFullChart()
            onExpand(false)
          }}
        >
          <IconArrowsMaximize size={18} />
          {t('mExpand')}
        </button>
      </div>
      <div className={cx(s.xs, s.dim)} style={{ padding: '8px 16px 16px' }}>
        {t('mChartHint')}
      </div>
      {full &&
        createPortal(
          <div className={s.chartFull} role="dialog" aria-modal="true" aria-label={title}>
            <div className={s.chartFullHead}>
              <div className={s.chartFullTitle}>
                <span className={s.bold}>{title}</span>
                <span className={cx(s.xs, s.dim, s.num)}>{rangeLabel(period, 'end')}</span>
              </div>
              <button
                type="button"
                className={s.iconBtn}
                onClick={() => {
                  exitFullChart()
                  onClose()
                }}
                aria-label={t('close')}
              >
                <IconX size={20} />
              </button>
            </div>
            <SeriesChips series={series} on={on} onToggle={toggle} />
            <div className={s.chartFullBody}>{body(true)}</div>
          </div>,
          document.body,
        )}
    </>
  )
}

export default ArchiveChart
