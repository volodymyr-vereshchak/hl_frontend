import { memo, type ReactNode } from 'react'
import {
  IconAlertTriangle,
  IconChevronRight,
  IconDatabaseOff,
  IconPencil,
} from '@tabler/icons-react'
import type { ArchiveRow } from '@/api/entities'
import { columnValues, fold } from '@/domain/aggregate'
import type { PeriodKind } from '@/domain/gasPeriod'
import { coverage, gasDayOfHour, newestFirst, type Slot } from '@/domain/missingPeriods'
import type { DayPage } from '@/domain/periodPaging'
import { cellFixMark } from '@/domain/volumeFix'
import { fill } from '@/lib/text'
import { useLanguage } from '@/locales/LanguageContext'
import { tableDigits, type MobileColumn } from './columns'
import { cx, dayMonth, hourText, nf, weekday, yearDay } from './format'
import s from './mobile.module.css'

interface Props {
  slots: Slot[]
  kind: PeriodKind
  columns: MobileColumn[]
  /** The fourth column, or none for a line that has only volumes. */
  extra: MobileColumn | undefined
  /** The gas day still running. */
  today: string
  /** The period crosses New Year: days carry their year. */
  withYear?: boolean
  /**
   * The gas days to list; the slots are still those of the whole period, so a
   * run of holes across the edge of a page is shown whole.
   */
  page?: DayPage
  /** Days folded or unfolded by hand; the newest is open unless told otherwise. */
  openDays: Record<string, boolean> | undefined
  onDayOpen: (day: string, open: boolean) => void
  onRow: (row: ArchiveRow) => void
  onPickExtra: () => void
  /** Given for a ДПД line only: its pressure unit is the reader's choice. */
  onPickUnit?: () => void
}

/** Alarm and intervention counters under the date. Icons, because "З1" in a
 *  mono font reads as 31. */
function Counters({ row }: { row: ArchiveRow }) {
  const { t } = useLanguage()
  // null is a counter that could not be loaded, and must not pass for "none".
  const badge = (n: number | null | undefined, label: string, icon: ReactNode) =>
    (n === null || (n ?? 0) > 0) && (
      <span className={s.counter} aria-label={`${label}: ${n ?? '—'}`}>
        {icon}
        {n == null ? '—' : n > 99 ? '99+' : n}
      </span>
    )
  return (
    <small>
      {badge(row.sys_counts, t('alarmsCount'), <IconAlertTriangle size={10} />)}
      {badge(row.edit_counts, t('changesCount'), <IconPencil size={10} />)}
    </small>
  )
}

/** A volume that stands in for a set-back totaliser carries a sign and a tint. */
function Volume({ row, kind, digits }: { row: ArchiveRow; kind: PeriodKind; digits: number }) {
  const mark = cellFixMark('volume', row, kind)
  const text = nf(row.volume, digits)
  if (!mark) return <>{text}</>
  return mark.tone === 'zeroed' ? (
    <span className={s.fixZeroed}>? {text}</span>
  ) : (
    <span className={s.fixHours}>≈ {text}</span>
  )
}

/**
 * The archive as a table, newest first, holes included.
 *
 * Memoised: opening a sheet re-renders the screen around it, and a year of
 * days is several hundred rows that have not changed.
 */
export const ArchiveList = memo(function ArchiveList({
  slots,
  kind,
  columns,
  extra,
  today,
  withYear = false,
  page,
  openDays,
  onDayOpen,
  onRow,
  onPickExtra,
  onPickUnit,
}: Props) {
  const { t } = useLanguage()
  const hourly = kind === 'hourly'
  const pressure = columns.find((c) => c.key === 'pressure')
  const grid = cx(s.row, !pressure && s.row2)

  const volumes = slots.flatMap((x) => (x.row ? [Number(x.row.volume)] : []))
  const volumeDigits = volumes.some((v) => Math.abs(v) >= 1000) ? 0 : 2
  const dayText = (key: string) => (withYear ? yearDay(key) : dayMonth(key))
  const label = (key: string) => (hourly ? hourText(key) : dayText(key))

  const inPage = (from: string, to: string) => !page || (from <= page.to && to >= page.from)
  const listed = (part: Slot[]) =>
    hourly
      ? newestFirst(part)
      : newestFirst(part).filter((item) =>
          item.type === 'row' ? inPage(item.key, item.key) : inPage(item.from, item.to),
        )

  const items = (part: Slot[]) =>
    listed(part).map((item, i) => {
      if (item.type === 'gap') {
        return (
          <div key={`gap${item.from}`} className={s.gap}>
            <IconDatabaseOff size={14} />
            <span>
              <span className={cx(s.num, s.bold)}>
                {item.count > 1 ? `${label(item.from)}–${label(item.to)}` : label(item.from)}
              </span>{' '}
              · {t('mNoDataGap')}
              {hourly && ` (${item.count} ${t('unitHourShort')})`}
            </span>
          </div>
        )
      }
      const { row } = item
      return (
        <button
          // The index too: the archive may hold the same hour twice.
          key={`${item.key}_${i}`}
          type="button"
          className={grid}
          onClick={() => onRow(row)}
        >
          <span className={s.when}>
            <span className={s.num}>
              {label(item.key)}
              {!hourly && <i>{weekday(item.key)}</i>}
            </span>
            <Counters row={row} />
          </span>
          <span className={cx(s.num, s.volume)}>
            <Volume row={row} kind={kind} digits={volumeDigits} />
          </span>
          {pressure && (
            <span className={s.num}>{nf(row.pressure, tableDigits(pressure, row.pressure))}</span>
          )}
          {extra && (
            <span className={s.num}>{nf(row[extra.key], tableDigits(extra, row[extra.key]))}</span>
          )}
        </button>
      )
    })

  // Several gas days of hours: a section per day, only the newest one open.
  const days = new Map<string, Slot[]>()
  if (hourly) {
    for (const slot of slots) {
      const day = gasDayOfHour(slot.key)
      if (!inPage(day, day)) continue
      const part = days.get(day)
      if (part) part.push(slot)
      else days.set(day, [slot])
    }
  }
  const newestDay = [...days.keys()].pop()

  return (
    <div className={s.table}>
      <div className={cx(grid, s.headRow)}>
        <span className={s.when}>{t(hourly ? 'mHour' : 'mDay')}</span>
        <span>
          {t('volume')}
          <small>{t('volumeUnit')}</small>
        </span>
        {pressure &&
          (onPickUnit ? (
            <button
              type="button"
              className={cx(s.headBtn, s.headBtnUnit)}
              onClick={onPickUnit}
              aria-label={`${t('pressureUnits')}: ${pressure.unit}`}
            >
              {pressure.label}
              <small>
                <u>{pressure.unit}</u>
              </small>
            </button>
          ) : (
            <span>
              {pressure.label}
              <small>{pressure.unit}</small>
            </span>
          ))}
        {extra && (
          <button
            type="button"
            className={s.headBtn}
            onClick={onPickExtra}
            aria-label={`${t('mColumnMetric')}: ${extra.label}`}
          >
            <u>{extra.short}</u>
            <small>{extra.unit}</small>
          </button>
        )}
      </div>

      {days.size > 1
        ? [...days.entries()].reverse().map(([day, part]) => {
            const open = openDays?.[day] ?? day === newestDay
            const { present, expected, missing } = coverage(part)
            const rows = part.flatMap((x) => (x.row ? [x.row] : []))
            return (
              <section key={day}>
                <button
                  type="button"
                  className={s.dayHead}
                  aria-expanded={open}
                  onClick={() => onDayOpen(day, !open)}
                >
                  <IconChevronRight size={14} className={cx(s.chevron, open && s.chevronOpen)} />
                  <span>
                    <span className={cx(s.num, s.bold, s.sm)}>{dayText(day)}</span>{' '}
                    <span className={cx(s.xs, s.dim)}>
                      {weekday(day)} ·{' '}
                      {missing ? (
                        <b className={s.warn}>
                          {fill(t('mOutOf'), { n: present, total: expected })} {t('unitHourShort')}
                        </b>
                      ) : (
                        `${present} ${t('unitHourShort')}`
                      )}
                      {day === today && ` · ${t('mOngoing')}`}
                    </span>
                  </span>
                  <span className={s.num}>
                    {nf(fold(columnValues(rows, 'volume'), 'sum'), volumeDigits)}
                  </span>
                </button>
                {open && items(part)}
              </section>
            )
          })
        : items(hourly ? ([...days.values()][0] ?? []) : slots)}
    </div>
  )
})
