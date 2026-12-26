/** What the alarm screens share and the other phone screens do not have. */
import { useEffect, type ReactNode } from 'react'
import { VisuallyHidden } from '@mantine/core'
import { IconAlertTriangle, IconCheck, IconChevronDown, IconMinus, IconX } from '@tabler/icons-react'
import { ApiError } from '@/lib/apiClient'
import { useLanguage } from '@/locales/LanguageContext'
import { hourMinute } from './alarmFormat'
import { cx, dayMonth } from './format'
import { useMobileNav, type ScreenName } from './nav'
import s from './mobile.module.css'

/** For a screen opened by its address alone: Back leads to `to`. */
export function useUnder(screen: ScreenName, to: string) {
  const { trail, putUnder } = useMobileNav()
  const alone = !trail.length
  useEffect(() => {
    if (!alone) return
    // After the step that led here is over: until then no other can begin.
    const timer = setTimeout(() => putUnder(screen, to))
    return () => clearTimeout(timer)
  }, [alone, putUnder, screen, to])
}

export function StateTag({ ongoing }: { ongoing: boolean }) {
  const { t } = useLanguage()
  return ongoing ? (
    <span className={cx(s.tag, s.tagLive)}>
      <IconAlertTriangle size={12} />
      {t('mAlarmLive')}
    </span>
  ) : (
    <span className={s.tag}>
      <IconCheck size={12} />
      {t('mAlarmDone')}
    </span>
  )
}

/**
 * A start or an end: the time over the date. `stamp` null is a start before
 * the window, whose edge is `edge`.
 */
export function Moment({
  stamp,
  edge,
  seconds,
}: {
  stamp: string | null
  edge: string | null
  seconds?: boolean
}) {
  const { t } = useLanguage()
  const day = stamp ?? edge
  return (
    <span className={s.moment}>
      <span className={s.num}>
        {stamp ? (seconds ? stamp.slice(11, 19) : hourMinute(stamp)) : t('mBeforeWindow')}
      </span>
      {day && <small>{dayMonth(day)}</small>}
    </span>
  )
}

/** The end of an alarm that has none yet. */
export function NoEnd() {
  const { t } = useLanguage()
  return (
    <span className={s.dim}>
      <span aria-hidden="true">—</span>
      <VisuallyHidden>{t('mStillOngoing')}</VisuallyHidden>
    </span>
  )
}

/** The box of a row that is itself the checkbox. */
export function CheckBox({ checked, muted }: { checked: boolean | 'mixed'; muted?: boolean }) {
  return (
    <span className={cx(s.check, checked && s.checkOn, muted && s.checkMuted)}>
      {checked === 'mixed' ? (
        <IconMinus size={16} stroke={3} />
      ) : (
        checked && <IconCheck size={16} stroke={3} />
      )}
    </span>
  )
}

/** One row of the tree of lines: the tick and the arrow are separate targets. */
export function TreeRow({
  level,
  checked,
  muted,
  name,
  note,
  open,
  openLabel,
  onCheck,
  onOpen,
}: {
  level: 0 | 1 | 2
  checked: boolean | 'mixed'
  /** Chosen through something larger. */
  muted?: boolean
  name: string
  note?: string
  open?: boolean
  openLabel?: string
  onCheck: () => void
  /** Absent where there is nothing to open. */
  onOpen?: () => void
}) {
  return (
    <div className={cx(s.treeRow, level === 1 && s.treeLevel1, level === 2 && s.treeLevel2)}>
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        className={s.treeCheck}
        onClick={onCheck}
      >
        <CheckBox checked={checked} muted={muted} />
        <span className={s.pickText}>
          <span className={cx(level === 0 && s.bold)}>{name}</span>
          {note && <span className={s.pickNote}>{note}</span>}
        </span>
      </button>
      {onOpen && (
        <button
          type="button"
          className={s.treeOpen}
          aria-expanded={open}
          aria-label={openLabel}
          onClick={onOpen}
        >
          <IconChevronDown size={20} className={cx(s.chevron, open && s.chevronUp)} />
        </button>
      )}
    </div>
  )
}

export function AlertButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div>
      <button type="button" className={cx(s.link, s.alertLink)} onClick={onClick}>
        {label}
      </button>
    </div>
  )
}

export function Alert({
  tone,
  icon,
  title,
  children,
  action,
  className,
}: {
  tone: 'amber' | 'red'
  icon: ReactNode
  title?: string
  children?: ReactNode
  action?: { label: string; onClick: () => void }
  className?: string
}) {
  return (
    <div className={cx(s.alert, tone === 'red' ? s.alertRed : s.alertAmber, className)} role="status">
      {icon}
      <div>
        {title && <div className={s.bold}>{title}</div>}
        {children}
        {action && <AlertButton {...action} />}
      </div>
    </div>
  )
}

/** The choice was not saved: no answer, or the server's own words about why. */
export function SaveError({ error, className }: { error: unknown; className?: string }) {
  const { t } = useLanguage()
  if (error == null) return null
  const refusal = error instanceof ApiError && error.status != null && error.status < 500
  return (
    <Alert tone="amber" icon={<IconAlertTriangle size={20} />} className={className}>
      {refusal ? `${t('mSaveRefused')} ${error.message}` : t('mSaveFailed')}
    </Alert>
  )
}

/** A screen drawn as a full-height sheet: a cross instead of Back, no bottom bar. */
export function SheetScreen({
  title,
  head,
  children,
  footer,
}: {
  title: string
  /** Stays in place above the scrolling part. */
  head?: ReactNode
  children: ReactNode
  footer?: ReactNode
}) {
  const { t } = useLanguage()
  const { goBack } = useMobileNav()
  return (
    <div className={cx(s.shell, s.sheetScreen)}>
      <header className={s.sheetHead}>
        <h1 className={s.sheetTitle}>{title}</h1>
        <button type="button" className={s.iconBtn} onClick={goBack} aria-label={t('close')}>
          <IconX size={20} />
        </button>
      </header>
      {head}
      <main className={s.sheetBody}>{children}</main>
      {footer && <div className={s.sheetFoot}>{footer}</div>}
    </div>
  )
}
