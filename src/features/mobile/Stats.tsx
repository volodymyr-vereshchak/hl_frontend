import { fold, type Aggregate } from '@/domain/aggregate'
import { useLanguage } from '@/locales/LanguageContext'
import { cx, nf } from './format'
import s from './mobile.module.css'

/** Min, average and max of a column, in a row of three. */
export function Stats({
  values,
  digits,
  rule,
}: {
  values: number[]
  digits: (v: number) => number
  /** Draw a line above: the block closes a card. */
  rule?: boolean
}) {
  const { t } = useLanguage()
  const items: [string, Aggregate][] = [
    ['aggregateMin', 'min'],
    ['aggregateAvg', 'avg'],
    ['aggregateMax', 'max'],
  ]
  return (
    <div className={cx(s.stats, rule && s.statsRule)}>
      {items.map(([label, how]) => {
        const v = fold(values, how)
        return (
          <div key={how}>
            <span className={s.cap}>{t(label)}</span>
            <span className={s.num}>{v == null ? '—' : nf(v, digits(v))}</span>
          </div>
        )
      })}
    </div>
  )
}
