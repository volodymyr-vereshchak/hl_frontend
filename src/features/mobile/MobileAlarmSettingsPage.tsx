import {
  IconAlertTriangle,
  IconBattery,
  IconBellOff,
  IconChevronRight,
  IconDeviceMobile,
  IconDownload,
  IconPencil,
  IconPlus,
  IconX,
} from '@tabler/icons-react'
import { notifyApi, type NotifySettings, type ScopeIds } from '@/api/notify'
import type { TreePlace } from '@/features/archive/useTreeData'
import { useLastPeriod } from '@/features/overview/useOverviewData'
import {
  androidApp,
  canCall,
  isOlderVersion,
  useAndroidApp,
  type AndroidState,
  type AppUpdate,
} from '@/lib/androidApp'
import { fmtDateTime } from '@/lib/lastDataTime'
import type { ChoiceChange } from '@/lib/notifyChoice'
import { fill, plural } from '@/lib/text'
import { useSlow } from '@/lib/useSlow'
import { useLanguage } from '@/locales/LanguageContext'
import { alarmName } from './alarmFormat'
import { Alert, AlertButton, CheckBox, SaveError, useUnder } from './alarmParts'
import { cx, nf } from './format'
import { lineLabels } from './lineNames'
import { branchLines, type ScopeBranch } from './lineScope'
import { MobileScreen } from './MobileScreen'
import { useMobileNav } from './nav'
import { ConnectionBanner, FailureState, ScreenSkeleton } from './parts'
import { screenState } from './screenState'
import { useAppPackage, useNotifyChoice, useScopeTree } from './useAlarms'
import s from './mobile.module.css'

const LINES_PATH = '/m/alarms/settings/lines'
const SETUP_PATH = '/m/alarms/settings/setup'

interface Chosen {
  key: string
  name: string
  note: string
  /** What of the choice this row is. */
  part: keyof ScopeIds
  id: number
}

/**
 * One row per thing chosen, in the order of the tree. A whole branch or ЛУМГ
 * without a line today is chosen all the same, and has its row.
 */
function chosenRows(
  tree: ScopeBranch[],
  places: TreePlace[],
  scope: ScopeIds,
  t: (key: string) => string,
): Chosen[] {
  const count = (n: number) => `${n} ${plural(n, t('mLines'))}`
  const rows: Chosen[] = []
  const single = tree.flatMap(branchLines).filter((l) => scope.line_ids.includes(l.id))
  const names = lineLabels(new Map(single.map((l) => [l.id, { calc: l.calc, line: l.name }])))
  for (const place of places) {
    const b = tree.find((x) => x.id === place.id)
    if (scope.branch_ids.includes(place.id)) {
      rows.push({
        key: `b${place.id}`,
        name: place.name,
        note: fill(t('mWholeBranch'), { lines: count(b ? branchLines(b).length : 0) }),
        part: 'branch_ids',
        id: place.id,
      })
      continue
    }
    for (const { id, name } of place.lumgs) {
      const lines = b?.lumgs.find((x) => x.id === id)?.lines ?? []
      if (scope.lumg_ids.includes(id)) {
        rows.push({
          key: `g${id}`,
          name,
          note: `${place.name} · ${fill(t('mWholeLumg'), { lines: count(lines.length) })}`,
          part: 'lumg_ids',
          id,
        })
        continue
      }
      for (const l of lines)
        if (scope.line_ids.includes(l.id))
          rows.push({
            key: `l${l.id}`,
            name: names.get(l.id) ?? l.name,
            note: `${place.name} · ${name}`,
            part: 'line_ids',
            id: l.id,
          })
    }
  }
  return rows
}

/** An iPad calls itself a Mac, but no Mac has a touch screen. */
const isApple = () =>
  /iPhone|iPod|iPad/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

/** In a browser: where the notifications come, and the app itself if the server has it. */
function BrowserCard() {
  const { t } = useLanguage()
  const apple = isApple()
  const app = useAppPackage(!apple)
  return (
    <div className={cx(s.card, s.appCard)}>
      <IconDeviceMobile size={20} />
      <div>
        <div className={s.bold}>{t(apple ? 'mAndroidOnly' : 'mAppOnlyTitle')}</div>
        {!apple && <div className={cx(s.sm, s.dim)}>{t('mAppOnlyText')}</div>}
        {!apple && app && (
          <>
            <a
              className={cx(s.btn, s.primary, s.appButton)}
              href={notifyApi.appUrl()}
              download={app.file_name}
            >
              <IconDownload size={20} />
              {t('mAppDownload')}
            </a>
            <div className={cx(s.xs, s.dim)}>
              {fill(t('mAppFile'), {
                name: app.file_name,
                version: app.version,
                size: `${nf(app.size / 1024 ** 2, 1)} ${t('mMegabytes')}`,
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/** Inside the app: the newer version, downloaded and installed by the app itself. */
function UpdateCard({ state, update }: { state: AndroidState; update: AppUpdate }) {
  const { t } = useLanguage()
  const { progress } = update
  const [text, label] = {
    available: [
      state.appVersion
        ? fill(t('mUpdateFrom'), { version: state.appVersion })
        : t('mUpdateKeeps'),
      t('mUpdate'),
    ],
    downloading: [
      t('mUpdateKeeps'),
      progress == null ? t('mUpdateLoading') : `${t('mUpdateLoading')} ${progress} %`,
    ],
    ready: [t('mUpdateReady'), t('mInstall')],
    failed: [t('mUpdateFailed'), t('mTryAgain')],
  }[update.state]
  return (
    <div className={cx(s.card, s.appCard)}>
      <IconDownload size={20} />
      <div>
        <div className={s.bold}>{fill(t('mAppNewer'), { version: update.version })}</div>
        <div className={cx(s.sm, update.state === 'failed' ? s.warn : s.dim)}>{text}</div>
        <button
          type="button"
          className={cx(s.btn, s.primary, s.appButton)}
          disabled={update.state === 'downloading'}
          onClick={androidApp.updateApp}
        >
          {label}
        </button>
      </div>
    </div>
  )
}

/** On or off, for this phone: kept by the app, so it needs no connection. */
function NotifySwitch({
  inApp,
  state,
  onToggle,
}: {
  inApp: boolean
  state: AndroidState | null
  onToggle: () => void
}) {
  const { t } = useLanguage()
  const on = !!state?.enabled
  const text = !inApp
    ? t('mOnlyInApp')
    : !state
      ? t('mAppUnreadable')
      : !on
        ? t('mOffHere')
        : t(state.notifications === 'granted' ? 'mOnHere' : 'mOnButHidden')
  return (
    <div className={s.section}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        className={s.pick}
        disabled={!state}
        onClick={onToggle}
      >
        <span className={s.pickText}>
          <span className={s.bold}>{t('mNotifySwitch')}</span>
          <span className={s.pickNote}>{text}</span>
        </span>
        <span className={cx(s.switch, on && s.switchOn)} />
      </button>
    </div>
  )
}

/** What Android took away, while the notifications are supposed to come. */
function PhoneAlerts({ state }: { state: AndroidState }) {
  const { t } = useLanguage()
  const { visit } = useMobileNav()
  if (!state.enabled) return null
  const asked = state.notifications === 'denied'
  const restricted = state.background === 'restricted'
  const pause = state.unusedPause === true
  // One block for the two, or they push the choice off the screen.
  const both = restricted && pause
  return (
    <>
      {state.notifications !== 'granted' && (
        <Alert
          tone="red"
          className={s.alertBlock}
          icon={<IconBellOff size={20} />}
          title={t('mNotifyDenied')}
          action={{
            label: t(asked ? 'mOpenPhoneSettings' : 'mAllowNotify'),
            onClick: () => (asked ? androidApp.openNotificationSettings() : visit(SETUP_PATH)),
          }}
        >
          {asked && t('mNotifyDeniedHint')}
        </Alert>
      )}
      {(restricted || pause) && (
        <Alert
          tone="amber"
          className={s.alertBlock}
          icon={restricted ? <IconBattery size={20} /> : <IconAlertTriangle size={20} />}
          title={t(both ? 'mMayNotCome' : restricted ? 'mBackgroundLimited' : 'mUnusedPause')}
        >
          {restricted && (
            <>
              {t(both ? 'mBackgroundShort' : 'mBackgroundLimitedHint')}
              {canCall('requestBackground') && (
                <AlertButton label={t('mAllowBackground')} onClick={androidApp.requestBackground} />
              )}
            </>
          )}
          {pause && (
            <>
              {t(both ? 'mUnusedPauseShort' : 'mUnusedPauseHint')}
              {canCall('openUnusedAppSettings') && (
                <AlertButton
                  label={t('mOpenSettings')}
                  onClick={androidApp.openUnusedAppSettings}
                />
              )}
            </>
          )}
        </Alert>
      )}
    </>
  )
}

function PhoneSection({ state }: { state: AndroidState }) {
  const { t } = useLanguage()
  // An app that cannot update itself does not know of a newer version either.
  const latest = useAppPackage(!canCall('updateApp'))
  const newer = !canCall('updateApp') && latest && isOlderVersion(state.appVersion, latest.version) ? latest.version : null
  const result =
    state.lastCheckResult === 'no_contact'
      ? t('mCheckNoContact')
      : state.lastCheckResult === 'signed_out'
        ? t('mCheckSignedOut')
        : null
  // Without the year: a check is minutes old, or something is wrong anyway.
  const checked = state.lastCheck && fmtDateTime(state.lastCheck).replace(/\.\d{4} /, ' ')
  return (
    <>
      <h2 className={s.sectionHead}>{t('mThisPhone')}</h2>
      <div className={s.section}>
        <div className={s.kv}>
          <span>{t('mLastCheck')}</span>
          <span className={cx(s.plain, checked && s.num)}>{checked ?? t('mNotYet')}</span>
          {result && <span className={cx(s.kvNote, s.warn)}>{result}</span>}
        </div>
        <div className={s.kv}>
          <span>{t('mNotifyPermission')}</span>
          <span className={cx(s.sm, s.bold)}>
            {t(state.notifications === 'granted' ? 'mPermissionYes' : 'mPermissionNo')}
          </span>
        </div>
        <div className={s.kv}>
          <span>{t('mBackgroundWork')}</span>
          <span className={cx(s.sm, s.bold)}>
            {t(state.background === 'allowed' ? 'mBackgroundYes' : 'mBackgroundNo')}
          </span>
        </div>
        <button type="button" className={s.pick} onClick={androidApp.openServerSettings}>
          <span className={s.pickText}>
            {t('mServerAddress')}
            {state.serverUrl && <span className={s.pickNote}>{state.serverUrl}</span>}
          </span>
          <IconChevronRight size={20} />
        </button>
        <div className={s.kv}>
          <span>{t('mAppVersion')}</span>
          <span className={cx(s.num, s.plain)}>{state.appVersion || '—'}</span>
          {newer && (
            <span className={cx(s.kvFull, s.sm)}>
              <span className={s.bold}>{fill(t('mAppNewer'), { version: newer })}</span>
              <span className={s.pickNote}>{t('mAppNewerHint')}</span>
            </span>
          )}
        </div>
      </div>
    </>
  )
}

/** Lines and alarms: the person's own, the same on all their phones. */
function Choice({
  settings,
  tree,
  places,
  clean,
  disabled,
  onSave,
}: {
  settings: NotifySettings
  tree: ScopeBranch[]
  places: TreePlace[]
  clean: (scope: ScopeIds) => ScopeIds
  disabled: boolean
  onSave: (change: ChoiceChange) => void
}) {
  const { t, currentLanguage } = useLanguage()
  const { visit } = useMobileNav()
  const { alarms, alarm_ids: chosen } = settings
  const scope = clean(settings.scope)
  /** Puts one part into the choice of the moment, or takes it out. */
  const setPart = (part: keyof ScopeIds, id: number, on: boolean) =>
    onSave((now) => {
      const was = clean(now.scope)
      const others = was[part].filter((x) => x !== id)
      return { scope: { ...was, [part]: on ? [...others, id] : others } }
    })
  const rows = chosenRows(tree, places, scope, t)
  const active = alarms.filter((a) => chosen.includes(a.id))

  return (
    <>
      {!rows.length && (
        <Alert
          tone="amber"
          className={s.alertBlock}
          icon={<IconAlertTriangle size={20} />}
          title={t('mNoLinesTitle')}
        >
          {t('mNoLinesText')}
        </Alert>
      )}
      <h2 className={s.sectionHead}>{t('mWhichLines')}</h2>
      <div className={s.section}>
        {rows.map((row) => (
          <div key={row.key} className={s.treeRow}>
            <span className={cx(s.treeCheck, s.pickText)}>
              <span>
                <span className={s.bold}>{row.name}</span>
                <span className={s.pickNote}>{row.note}</span>
              </span>
            </span>
            <button
              type="button"
              className={s.treeOpen}
              disabled={disabled}
              aria-label={fill(t('mRemove'), { name: row.name })}
              onClick={() => setPart(row.part, row.id, false)}
            >
              <IconX size={20} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className={cx(s.pick, s.accent)}
          disabled={disabled}
          onClick={() => visit(LINES_PATH)}
        >
          {rows.length ? <IconPencil size={20} /> : <IconPlus size={20} />}
          <span className={cx(s.pickText, s.bold)}>
            {t(rows.length ? 'mChangeLines' : 'mPickLines')}
          </span>
          <IconChevronRight size={20} />
        </button>
        {!rows.length &&
          tree.length <= 2 &&
          tree.map((b) => {
            const n = branchLines(b).length
            return (
              <button
                key={b.id}
                type="button"
                className={cx(s.pick, s.accent)}
                disabled={disabled}
                onClick={() => setPart('branch_ids', b.id, true)}
              >
                <IconPlus size={20} />
                <span className={s.pickText}>
                  <span className={s.bold}>{fill(t('mTakeBranch'), { name: b.name })}</span>
                  <span className={s.pickNote}>
                    {fill(t('mTakeBranchHint'), { lines: `${n} ${plural(n, t('mLines'))}` })}
                  </span>
                </span>
              </button>
            )
          })}
      </div>

      <h2 className={s.sectionHead}>
        {t('mWhichAlarms')}
        <span>{fill(t('mOutOf'), { n: active.length, total: alarms.length })}</span>
      </h2>
      {alarms.length > 0 && (
        <div className={s.section}>
          {alarms.map((a) => {
            const on = chosen.includes(a.id)
            const about = currentLanguage === 'uk' ? a.description_uk : a.description_ru
            return (
              <button
                key={a.id}
                type="button"
                role="checkbox"
                aria-checked={on}
                className={s.pick}
                disabled={disabled}
                onClick={() =>
                  // Of the present list only: the server refuses an alarm it no longer has.
                  onSave((now) => ({
                    alarm_ids: now.alarms
                      .map((x) => x.id)
                      .filter((id) => (id === a.id ? !on : now.alarm_ids.includes(id))),
                  }))
                }
              >
                <span className={s.pickText}>
                  {alarmName(a, currentLanguage)}
                  {about && <span className={s.pickNote}>{about}</span>}
                </span>
                <CheckBox checked={on} />
              </button>
            )
          })}
        </div>
      )}
      <div className={s.sectionNote}>{t('mChoiceShared')}</div>
    </>
  )
}

/** Notification settings: this phone's switch, and the person's lines and alarms. */
export function MobileAlarmSettingsPage() {
  const { t } = useLanguage()
  const { visit } = useMobileNav()
  const { inApp, state: app, setEnabled } = useAndroidApp()
  const heartbeat = useLastPeriod()
  const { query, settings, saving, error, save } = useNotifyChoice()
  const { query: treeQuery, tree, places, clean } = useScopeTree()
  useUnder('overview', '/m/overview')

  const main = query.data ? (treeQuery.data ? query : treeQuery) : query
  const state = screenState(main, heartbeat)
  const slow = useSlow(state.body === 'loading' || saving)
  const refresh = () => {
    void heartbeat.refetch()
    void query.refetch()
    if (!treeQuery.data) void treeQuery.refetch()
  }

  const toggle = () => {
    if (app?.enabled) setEnabled(false)
    else if (app?.notifications === 'granted' && app.background === 'allowed') setEnabled(true)
    else visit(SETUP_PATH)
  }

  const choice = () => {
    if (settings && tree && places)
      return (
        <Choice
          settings={settings}
          tree={tree}
          places={places}
          clean={clean}
          disabled={state.banner === 'offline'}
          onSave={(change) => void save(change)}
        />
      )
    if (state.body === 'loading') return <ScreenSkeleton rows={5} twoLine />
    return <FailureState state={state} onRetry={refresh} />
  }

  return (
    <MobileScreen
      screen="alarmSettings"
      title={t('mNotifications')}
      sub={t('mNotificationsSub')}
      banner={
        <ConnectionBanner
          state={state}
          slow={slow}
          updatedAt={main.dataUpdatedAt}
          onRetry={refresh}
        />
      }
      ready={!!query.data && !!tree}
      sheet={null}
    >
      {!inApp && <BrowserCard />}
      {app?.update && canCall('updateApp') && <UpdateCard state={app} update={app.update} />}
      {app && <PhoneAlerts state={app} />}
      <NotifySwitch inApp={inApp} state={app} onToggle={toggle} />
      <SaveError error={error} className={s.alertBlock} />
      {choice()}
      {app && <PhoneSection state={app} />}
      <div className={s.sectionEnd} />
    </MobileScreen>
  )
}
