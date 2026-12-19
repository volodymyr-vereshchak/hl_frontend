import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react'
import { PAGE_UNITS, type DayPage, type PageUnit } from '@/domain/periodPaging'
import type { PeriodKind } from '@/domain/gasPeriod'
import { fill } from '@/lib/text'
import { useLanguage } from '@/locales/LanguageContext'
import { cx, fullDay, monthTitle, nf, rangeLabel, weekday } from './format'
import { EVENT_PAGE_SIZES } from './useEventPage'
import s from './mobile.module.css'

/** What a page covers, as the reader names it. */
function pageTitle(page: DayPage, unit: PageUnit): string {
  if (page.from === page.to) return `${fullDay(page.from)}, ${weekday(page.from)}`
  if (
    unit === 'month' &&
    page.from.endsWith('-01') &&
    page.from.slice(0, 7) === page.to.slice(0, 7)
  )
    return monthTitle(page.from)
  return rangeLabel(page, 'end')
}

interface Choice {
  value: string
  label: string
}

/**
 * Pages of a list, newest first like the list: page 1 is the newest, › goes on
 * to page 2 and older, ‹ back towards page 1.
 */
function PagerBar({
  title,
  index,
  count,
  onIndex,
  size,
}: {
  title: string
  index: number
  count: number
  onIndex: (index: number) => void
  /** The choice of the page size; absent in the copy under the list. */
  size?: { value: string; options: Choice[]; onChange: (value: string) => void }
}) {
  const { t } = useLanguage()
  return (
    <div className={s.pager} role="navigation" aria-label={t('mPageSize')}>
      <button
        type="button"
        className={cx(s.iconBtn, s.square)}
        disabled={index <= 0}
        onClick={() => onIndex(index - 1)}
        aria-label={t('mPrevPage')}
      >
        <IconChevronLeft size={20} />
      </button>
      <div className={s.pagerMain}>
        <span className={cx(s.bold, s.sm)}>{title}</span>
        <span className={cx(s.xs, s.dim, s.num)}>
          {fill(t('mOutOf'), { n: index + 1, total: count })}
        </span>
      </div>
      <button
        type="button"
        className={cx(s.iconBtn, s.square)}
        disabled={index >= count - 1}
        onClick={() => onIndex(index + 1)}
        aria-label={t('mNextPage')}
      >
        <IconChevronRight size={20} />
      </button>
      {size && (
        <select
          className={s.pagerUnit}
          value={size.value}
          aria-label={t('mPageSize')}
          onChange={(e) => size.onChange(e.currentTarget.value)}
        >
          {size.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

/** Pages of an archive: stretches of the calendar. */
export function Pager({
  kind,
  pages,
  index,
  unit,
  onIndex,
  onUnit,
  units = true,
}: {
  kind: PeriodKind
  pages: DayPage[]
  index: number
  unit: PageUnit
  onIndex: (index: number) => void
  onUnit: (unit: PageUnit) => void
  /** Off in the copy under the list, which has only the arrows. */
  units?: boolean
}) {
  const { t } = useLanguage()
  const page = pages[index]
  if (!page) return null
  return (
    <PagerBar
      title={pageTitle(page, unit)}
      index={index}
      count={pages.length}
      onIndex={onIndex}
      size={
        units
          ? {
              value: unit,
              options: PAGE_UNITS[kind].map((u) => ({ value: u.unit, label: t(u.labelKey) })),
              onChange: (value) => onUnit(value as PageUnit),
            }
          : undefined
      }
    />
  )
}

/** Pages of a list of events: numbers of rows. */
export function RowPager({
  total,
  size,
  index,
  onIndex,
  onSize,
}: {
  total: number
  size: number
  index: number
  onIndex: (index: number) => void
  /** Absent in the copy under the list. */
  onSize?: (size: number) => void
}) {
  const first = index * size + 1
  const last = Math.min(first + size - 1, total)
  return (
    <PagerBar
      title={first < last ? `${nf(first, 0)}–${nf(last, 0)}` : nf(last, 0)}
      index={index}
      count={Math.ceil(total / size)}
      onIndex={onIndex}
      size={
        onSize && {
          value: String(size),
          options: EVENT_PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) })),
          onChange: (value) => onSize(Number(value)),
        }
      }
    />
  )
}
