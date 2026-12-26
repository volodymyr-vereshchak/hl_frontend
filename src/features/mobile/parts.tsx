import { Fragment, useState, type ReactNode } from 'react'
import { Drawer } from '@mantine/core'
import {
  IconAlertCircle,
  IconArrowDownRight,
  IconArrowUpRight,
  IconCheck,
  IconClockHour4,
  IconDatabaseOff,
  IconMinus,
  IconRefresh,
  IconWifiOff,
  IconX,
} from '@tabler/icons-react'
import { lastDataTime } from '@/lib/lastDataTime'
import { fill } from '@/lib/text'
import { useLanguage } from '@/locales/LanguageContext'
import { cx, nf, volumeText } from './format'
import { useMobileNav } from './nav'
import { receivedAt, type ScreenState } from './screenState'
import s from './mobile.module.css'

// ── Sheets ──────────────────────────────────────────────────────────────────

export interface SheetContent {
  title: ReactNode
  body: ReactNode
  footer?: ReactNode
  full?: boolean
}

/**
 * The one bottom sheet of a screen. `content` is null when nothing is open;
 * the last content stays drawn while the sheet slides away.
 */
export function Sheet({ content }: { content: SheetContent | null }) {
  const { t } = useLanguage()
  const { closeSheet } = useMobileNav()
  const [last, setLast] = useState<SheetContent | null>(content)
  if (content && content !== last) setLast(content)
  const shown = content ?? last

  return (
    <Drawer.Root
      opened={!!content}
      onClose={closeSheet}
      position="bottom"
      size="auto"
      // Not `className` on the content: Mantine puts that on its wrapper as well.
      classNames={{ content: cx(s.sheet, shown?.full && s.sheetFull) }}
      styles={{ inner: { justifyContent: 'center' } }}
    >
      <Drawer.Overlay backgroundOpacity={0.55} />
      <Drawer.Content>
        {shown && (
          <>
            <div className={s.sheetHead}>
              <Drawer.Title className={s.sheetTitle}>{shown.title}</Drawer.Title>
              <button type="button" className={s.iconBtn} onClick={closeSheet} aria-label={t('close')}>
                <IconX size={20} />
              </button>
            </div>
            <div className={s.sheetBody}>{shown.body}</div>
            {shown.footer && <div className={s.sheetFoot}>{shown.footer}</div>}
          </>
        )}
      </Drawer.Content>
    </Drawer.Root>
  )
}

/** One choice of a list, with a check mark on the current one. */
export function Pick({
  on,
  onClick,
  children,
}: {
  on?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className={cx(s.pick, on && s.pickOn)}
      aria-pressed={!!on}
      onClick={onClick}
    >
      <span className={s.pickText}>{children}</span>
      {on && <IconCheck size={20} />}
    </button>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div className={cx(s.segmented, className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={cx(o.value === value && s.segOn)}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ── States ──────────────────────────────────────────────────────────────────

export function StateMessage({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode
  title: ReactNode
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className={s.state} role="status">
      {icon}
      <div className={s.stateTitle}>{title}</div>
      {children && <div className={cx(s.dim, s.sm)}>{children}</div>}
      {action}
    </div>
  )
}

const STATE_ICON = { size: 40, stroke: 1.5 } as const

function RetryButton({ onRetry }: { onRetry: () => void }) {
  const { t } = useLanguage()
  return (
    <button type="button" className={cx(s.btn, s.primary)} onClick={onRetry}>
      <IconRefresh size={20} />
      {t('retry')}
    </button>
  )
}

/** Nothing could be loaded: no connection, or the server answered an error. */
export function FailureState({
  state,
  note,
  onRetry,
}: {
  state: ScreenState
  /** Second line of the no-connection message; the last data time by default. */
  note?: string
  onRetry: () => void
}) {
  const { t } = useLanguage()
  if (state.body === 'offline') {
    const last = lastDataTime()
    const second = note ?? (last ? fill(t('connLastData'), { time: last }) : null)
    return (
      <StateMessage
        icon={<IconWifiOff {...STATE_ICON} />}
        title={t('connNoServer')}
        action={<RetryButton onRetry={onRetry} />}
      >
        {t('connCheckVpn')}
        {second && (
          <>
            <br />
            {second}
          </>
        )}
      </StateMessage>
    )
  }
  return (
    <StateMessage
      icon={<IconAlertCircle {...STATE_ICON} />}
      title={t('errorLoading')}
      action={<RetryButton onRetry={onRetry} />}
    >
      {state.status != null && fill(t('connServerStatus'), { status: state.status })}
    </StateMessage>
  )
}

export function EmptyState({
  icon = <IconDatabaseOff {...STATE_ICON} />,
  title,
  children,
  action,
}: {
  icon?: ReactNode
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <StateMessage icon={icon} title={title} action={action}>
      {children}
    </StateMessage>
  )
}

/** The strip under the header: the data below it is old, or late. */
export function ConnectionBanner({
  state,
  slow,
  updatedAt,
  onRetry,
}: {
  state: ScreenState
  slow: boolean
  updatedAt: number
  onRetry: () => void
}) {
  const { t } = useLanguage()
  if (state.banner) {
    const offline = state.banner === 'offline'
    const Icon = offline ? IconWifiOff : IconAlertCircle
    return (
      <div className={s.banner} role="status">
        <Icon size={20} />
        <div>
          <div className={cx(s.bold, s.warn)}>{t(offline ? 'connNoServer' : 'errorLoading')}</div>
          {fill(t('connShownFrom'), { time: receivedAt(updatedAt) })}{' '}
          {offline
            ? t('connCheckVpn')
            : state.status != null && fill(t('connServerStatus'), { status: state.status })}
        </div>
        <button type="button" className={s.link} onClick={onRetry}>
          {t('retry')}
        </button>
      </div>
    )
  }
  if (!slow) return null
  return (
    <div className={s.banner} role="status">
      <IconClockHour4 size={20} />
      <div>
        <div className={cx(s.bold, s.warn)}>{t('connSlow')}</div>
        {t('connSlowHint')}
      </div>
    </div>
  )
}

/** Grey bars in the shape of the screen that is loading. */
export function ScreenSkeleton({ rows, twoLine }: { rows: number; twoLine?: boolean }) {
  const { t } = useLanguage()
  const bar = (height: number, width: string, marginTop = 0) => (
    <div className={s.skeleton} style={{ height, width, marginTop }} />
  )
  return (
    <div aria-busy="true" aria-label={t('loading')}>
      <div className={s.card}>
        {bar(12, '55%')}
        {bar(26, '70%', 8)}
      </div>
      <div className={s.table}>
        {Array.from({ length: rows }, (_, i) => (
          <div
            key={i}
            style={{
              padding: twoLine ? 12 : '11px 12px',
              borderTop: i ? '1px solid var(--hlv-border)' : undefined,
            }}
          >
            {twoLine ? (
              <Fragment>
                {bar(13, `${50 + ((i * 13) % 40)}%`)}
                {bar(18, '100%', 8)}
              </Fragment>
            ) : (
              bar(22, '100%')
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Values ──────────────────────────────────────────────────────────────────

interface Change {
  change: number
  changePercent: number
  isIncrease: boolean
  isDecrease: boolean
}

/**
 * Change against the previous value, always neutral grey: in a dense list red
 * is kept for "this data is not current". `previous` of 0 has no percentage,
 * and a dash says so where "0 %" would claim nothing changed.
 */
export function ChangeText({
  value,
  previous,
  absolute,
}: {
  value: Change
  previous: number
  /** Show the amount as well as the share. */
  absolute?: boolean
}) {
  const Icon = value.isIncrease ? IconArrowUpRight : value.isDecrease ? IconArrowDownRight : IconMinus
  const percent =
    previous === 0 ? null : `${value.changePercent > 0 ? '+' : ''}${nf(value.changePercent, 1)} %`
  if (!absolute && percent === null && value.change === 0) return <>—</>
  return (
    <span className={s.change}>
      <Icon size={12} />
      <span className={s.num}>
        {absolute
          ? `${volumeText(Math.abs(value.change))}${percent ? ` (${percent})` : ''}`
          : (percent ?? '—')}
      </span>
    </span>
  )
}
