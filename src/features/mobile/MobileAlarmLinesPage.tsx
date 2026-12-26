import { useEffect, useMemo, useRef, useState } from 'react'
import { Modal } from '@mantine/core'
import { IconInfoCircle, IconSearch } from '@tabler/icons-react'
import { useBlocker } from 'react-router-dom'
import type { ScopeIds } from '@/api/notify'
import { useLastPeriod } from '@/features/overview/useOverviewData'
import { fill, plural } from '@/lib/text'
import { useSlow } from '@/lib/useSlow'
import { useLanguage } from '@/locales/LanguageContext'
import { Alert, SaveError, SheetScreen, TreeRow, useUnder } from './alarmParts'
import { cx } from './format'
import { SearchField } from './LinePicker'
import {
  branchLines,
  chosenLines,
  sameScope,
  tapOn,
  toggleNode,
  wholeOf,
  withTaps,
  type ScopeBranch,
  type ScopeNode,
  type Tap,
} from './lineScope'
import { useMobileNav } from './nav'
import { ConnectionBanner, FailureState, ScreenSkeleton, StateMessage } from './parts'
import { screenState } from './screenState'
import { useNotifyChoice, useScopeTree } from './useAlarms'
import s from './mobile.module.css'

interface ListProps {
  tree: ScopeBranch[]
  scope: ScopeIds
  chosen: Set<number>
  onToggle: (node: ScopeNode) => void
}

function LineTree({ tree, scope, chosen, onToggle }: ListProps) {
  const { t } = useLanguage()
  // One or two branches are opened at once; more would push each other away.
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(tree.length <= 2 ? tree.map((b) => [`b${b.id}`, true]) : []),
  )
  const count = (n: number) => `${n} ${plural(n, t('mLines'))}`
  const partly = (k: number, n: number) => (k ? fill(t('mChosenOf'), { k, n }) : count(n))
  const mark = (whole: boolean, k: number) => whole || (k > 0 && ('mixed' as const))
  const opener = (key: string, name: string) => ({
    open: !!open[key],
    openLabel: fill(t('mShowLinesOf'), { name }),
    onOpen: () => setOpen((o) => ({ ...o, [key]: !o[key] })),
  })
  const among = (lines: { id: number }[]) => lines.filter((l) => chosen.has(l.id)).length

  return tree.map((branch) => {
    const lines = branchLines(branch)
    const taken = among(lines)
    const whole = scope.branch_ids.includes(branch.id)
    return (
      <section key={branch.id} aria-label={branch.name}>
        <TreeRow
          level={0}
          checked={mark(whole, taken)}
          name={branch.name}
          note={
            whole
              ? fill(t('mWholeBranch'), { lines: count(lines.length) })
              : partly(taken, lines.length)
          }
          onCheck={() => onToggle({ kind: 'branch', branch })}
          {...opener(`b${branch.id}`, branch.name)}
        />
        {open[`b${branch.id}`] &&
          branch.lumgs.map((lumg) => {
            const own = scope.lumg_ids.includes(lumg.id)
            const k = among(lumg.lines)
            const n = lumg.lines.length
            return (
              <section key={lumg.id} aria-label={lumg.name}>
                <TreeRow
                  level={1}
                  checked={mark(whole || own, k)}
                  muted={whole}
                  name={lumg.name}
                  note={
                    own
                      ? fill(t('mWholeLumgTree'), { lines: count(n) })
                      : whole
                        ? count(n)
                        : partly(k, n)
                  }
                  onCheck={() => onToggle({ kind: 'lumg', branch, lumg })}
                  {...opener(`g${lumg.id}`, lumg.name)}
                />
                {open[`g${lumg.id}`] &&
                  lumg.lines.map((line) => (
                    <TreeRow
                      key={line.id}
                      level={2}
                      checked={chosen.has(line.id)}
                      muted={whole || own}
                      name={line.name}
                      note={line.calc}
                      onCheck={() => onToggle({ kind: 'line', branch, lumg, line })}
                    />
                  ))}
              </section>
            )
          })}
      </section>
    )
  })
}

/** Lines found by their name or their calculator's, in all branches. */
function FoundLines({ tree, scope, chosen, onToggle, query }: ListProps & { query: string }) {
  const { t } = useLanguage()
  const q = query.toLowerCase()
  const groups = tree
    .map((branch) => ({
      branch,
      found: branch.lumgs.flatMap((lumg) =>
        lumg.lines
          .filter((l) => l.name.toLowerCase().includes(q) || l.calc.toLowerCase().includes(q))
          .map((line) => ({ lumg, line })),
      ),
    }))
    .filter((g) => g.found.length > 0)
  if (!groups.length)
    return (
      <StateMessage icon={<IconSearch size={40} stroke={1.5} />} title={t('nothingFound')}>
        {t('mPhysicalOnly')}
      </StateMessage>
    )
  return groups.map(({ branch, found }) => (
    <section key={branch.id} aria-label={branch.name}>
      <div className={s.pickGroup}>{branch.name}</div>
      {found.map(({ lumg, line }) => {
        const whole = wholeOf(scope, branch, lumg)
        const through = whole.branch ? t('mInBranch') : whole.lumg ? t('mInLumg') : null
        return (
          <TreeRow
            key={line.id}
            level={0}
            checked={chosen.has(line.id)}
            muted={!!through}
            name={line.name}
            note={[lumg.name, line.calc, through].filter(Boolean).join(' · ')}
            onCheck={() => onToggle({ kind: 'line', branch, lumg, line })}
          />
        )
      })}
    </section>
  ))
}

/** The lines the alarms are followed on. Nothing is saved until the button is pressed. */
export function MobileAlarmLinesPage() {
  const { t } = useLanguage()
  const { goBack } = useMobileNav()
  const heartbeat = useLastPeriod()
  const { query: settings, settings: choice, error, save } = useNotifyChoice()
  const { query: treeQuery, tree, clean } = useScopeTree()
  useUnder('alarmSettings', '/m/alarms/settings')

  // Kept as taps, not as their result: the choice under them may still change,
  // by a save on its way or on another device.
  const [taps, setTaps] = useState<Tap[]>([])
  const saved = useMemo(() => (tree && choice ? clean(choice.scope) : null), [tree, choice, clean])
  const scope = useMemo(() => tree && saved && withTaps(tree, saved, taps), [tree, saved, taps])
  const [broken, setBroken] = useState<'branch' | 'lumg' | null>(null)
  const [query, setQuery] = useState('')
  const chosen = useMemo(() => (tree && scope ? chosenLines(tree, scope) : null), [tree, scope])

  const changed = !!scope && !!saved && !sameScope(scope, saved)
  /** Saved: the way back is free although this render still knows of changes. */
  const done = useRef(false)
  const blocker = useBlocker(() => changed && !done.current)
  const [saving, setSaving] = useState(false)

  /** A save may outlast the screen, and must not lead anybody out of the next one. */
  const here = useRef(false)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])

  /** Resolves to whether it is saved and this screen is to be left. */
  const store = async () => {
    if (!tree) return false
    setSaving(true)
    const ok = await save((now) => ({ scope: withTaps(tree, clean(now.scope), taps) }))
    if (!here.current) return false
    setSaving(false)
    done.current = ok
    return ok
  }
  const finish = async () => {
    if (!changed || (await store())) goBack()
  }

  const main = settings.data ? treeQuery : settings
  const state = screenState(main, heartbeat)
  const offline = state.banner === 'offline'
  const slow = useSlow(state.body === 'loading' || saving)
  const refresh = () => {
    void heartbeat.refetch()
    void settings.refetch()
    if (!treeQuery.data) void treeQuery.refetch()
  }

  const ready = tree && scope && chosen
  const toggle = (node: ScopeNode) => {
    if (!scope || saving) return
    setTaps([...taps, tapOn(scope, node)])
    setBroken(toggleNode(scope, node).broken)
  }
  const list = ready && { tree, scope, chosen, onToggle: toggle }
  const n = chosen?.size ?? 0

  return (
    <SheetScreen
      title={t('mLinesTitle')}
      head={
        <>
          <ConnectionBanner
            state={state}
            slow={slow}
            updatedAt={main.dataUpdatedAt}
            onRetry={refresh}
          />
          {ready && (
            <div className={s.treeSearch}>
              <SearchField value={query} onChange={setQuery} />
            </div>
          )}
          {broken && (
            <Alert tone="amber" className={s.alertSheet} icon={<IconInfoCircle size={20} />}>
              {t(broken === 'branch' ? 'mBranchBroken' : 'mLumgBroken')}
            </Alert>
          )}
          <SaveError error={error} className={s.alertSheet} />
        </>
      }
      footer={
        ready && (
          <button
            type="button"
            className={cx(s.btn, s.primary)}
            disabled={saving || offline}
            onClick={() => void finish()}
          >
            {saving
              ? t('mSaving')
              : n
                ? fill(t('mSaveLines'), { lines: `${n} ${plural(n, t('mLines'))}` })
                : t('mSave')}
          </button>
        )
      }
    >
      {list ? (
        <>
          {query.trim() ? <FoundLines {...list} query={query.trim()} /> : <LineTree {...list} />}
          {!query.trim() && <div className={s.treeNote}>{t('mPhysicalOnly')}</div>}
        </>
      ) : state.body === 'loading' ? (
        <ScreenSkeleton rows={6} twoLine />
      ) : (
        <FailureState state={state} onRetry={refresh} />
      )}
      <Modal
        opened={blocker.state === 'blocked'}
        onClose={() => !saving && blocker.reset?.()}
        title={t('mSaveChanges')}
        centered
        closeButtonProps={{ size: 44, iconSize: 20, 'aria-label': t('close'), disabled: saving }}
      >
        <div className={cx(s.root, s.confirm)}>
          <button
            type="button"
            className={cx(s.btn, s.primary)}
            disabled={saving || offline}
            onClick={async () => {
              if (await store()) blocker.proceed?.()
              else if (here.current) blocker.reset?.()
            }}
          >
            {t(saving ? 'mSaving' : 'mSave')}
          </button>
          <button
            type="button"
            className={s.btn}
            disabled={saving}
            onClick={() => blocker.proceed?.()}
          >
            {t('mDontSave')}
          </button>
        </div>
      </Modal>
    </SheetScreen>
  )
}
