import { useState } from 'react'
import { DatePicker, DatesProvider, useDatesContext } from '@mantine/dates'
import { getContractHour } from '@/domain/commercialDay'
import {
  periodPresets,
  type GasPeriod,
  type PeriodChoice,
  type PeriodKind,
} from '@/domain/gasPeriod'
import { fill } from '@/lib/text'
import { useLanguage } from '@/locales/LanguageContext'
import { clock, cx, rangeLabel } from './format'
import s from './mobile.module.css'

const rangeText = (p: GasPeriod) => rangeLabel(p, 'none', '–')

/** Presets apply at once; a range from the calendar waits for «Застосувати». */
export function PeriodPanel({
  kind,
  period,
  today,
  onApply,
}: {
  kind: PeriodKind
  period: GasPeriod
  today: string
  onApply: (period: PeriodChoice) => void
}) {
  const { t } = useLanguage()
  const [range, setRange] = useState<[string | null, string | null]>([period.from, period.to])
  const [from, to] = range
  // One tap picks one day; a second one makes it a range.
  const draft = from ? { from, to: to ?? from } : null
  const hour = getContractHour()
  // Six week rows in every month: a month of five rows would make the sheet
  // shorter, and the sheet sits on the bottom edge — the month arrows would
  // jump under a thumb tapping through months. A nested provider replaces the
  // outer one, so the app's locale and week settings are carried over.
  const { locale, firstDayOfWeek, weekendDays, labelSeparator } = useDatesContext()
  const dates = { locale, firstDayOfWeek, weekendDays, labelSeparator, consistentWeeks: true }

  return (
    <>
      <div className={s.presets}>
        {periodPresets(kind, today).map(({ id, labelKey, days, ...p }) => {
          const on = p.from === period.from && p.to === period.to
          return (
            <button
              key={id}
              type="button"
              className={cx(s.preset, on && s.presetOn)}
              aria-pressed={on}
              onClick={() => onApply({ preset: id })}
            >
              {fill(t(labelKey), { n: days ?? '' })}
              <br />
              <span className={cx(s.num, s.xs, s.dim)} style={{ fontWeight: 400 }}>
                {rangeText(p)}
              </span>
            </button>
          )
        })}
      </div>
      <DatesProvider settings={dates}>
        <DatePicker
          type="range"
          allowSingleDateInRange
          fullWidth
          hideOutsideDates
          className={s.calendar}
          classNames={{
            day: s.calendarDay,
            calendarHeaderControl: s.calendarControl,
            calendarHeaderLevel: s.calendarControl,
          }}
          value={range}
          onChange={setRange}
          defaultDate={period.to}
          maxDate={today}
          ariaLabels={{
            previousMonth: t('mPreviousMonth'),
            nextMonth: t('mNextMonth'),
          }}
        />
      </DatesProvider>
      <div className={cx(s.xs, s.dim)} style={{ margin: '6px 0 12px' }}>
        {fill(t('mGasDayNote'), { from: clock(hour), to: clock(hour), last: clock(hour - 1) })}
      </div>
      <div className={s.applyBar}>
        <button
          type="button"
          className={cx(s.btn, s.primary)}
          disabled={!draft}
          onClick={() => draft && onApply(draft)}
        >
          <span>
            {t('apply')} <span className={s.num}>{draft && rangeText(draft)}</span>
          </span>
        </button>
      </div>
    </>
  )
}
