import { useState } from 'react'
import { IconCheck, IconChevronDown, IconSearch } from '@tabler/icons-react'
import type { TreeBranch, TreeLine, TreeLumg } from '@/features/archive/useTreeData'
import { useEnsureValidBranch } from '@/features/reports/useBranchLines'
import { useLanguage } from '@/locales/LanguageContext'
import { useSelectionStore } from '@/store/selectionStore'
import { cx } from './format'
import { useMobileNav } from './nav'
import { Pick, StateMessage, type SheetContent } from './parts'
import s from './mobile.module.css'

export function SearchField({
  value,
  onChange,
  autoFocus,
}: {
  value: string
  onChange: (value: string) => void
  autoFocus?: boolean
}) {
  const { t } = useLanguage()
  return (
    <label className={s.search}>
      <IconSearch size={20} />
      <input
        type="search"
        value={value}
        placeholder={t('searchLine')}
        aria-label={t('searchLine')}
        autoComplete="off"
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
    </label>
  )
}

/** Every line of a ЛУМГ, with the calculator a physical one hangs off. */
function linesOf(lumg: TreeLumg): { line: TreeLine; calc?: string }[] {
  return [
    ...lumg.calcs.flatMap((c) => c.lines.map((line) => ({ line, calc: c.name }))),
    ...lumg.virtualLines.map((line) => ({ line })),
    ...lumg.dpdLines.map((line) => ({ line })),
  ]
}

export function LinePicker({
  tree,
  lineId,
  inSheet,
  onPick,
}: {
  tree: TreeBranch[]
  lineId: number | null
  /** Opened over an archive, as opposed to filling a screen with no line yet. */
  inSheet?: boolean
  onPick: (line: TreeLine) => void
}) {
  const { t } = useLanguage()
  const { openSheet } = useMobileNav()
  const branchId = useSelectionStore((st) => st.branchId)
  useEnsureValidBranch(tree)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()

  const branch = tree.find((b) => b.id === branchId)
  const groups = (branch?.lumgs ?? [])
    .map((lumg) => ({
      lumg,
      lines: linesOf(lumg).filter(
        ({ line, calc }) =>
          !q || line.name.toLowerCase().includes(q) || calc?.toLowerCase().includes(q),
      ),
    }))
    .filter((g) => g.lines.length > 0)

  return (
    <>
      <div className={s.pickHead}>
        <button
          type="button"
          className={s.pick}
          onClick={() => openSheet({ k: 'branch', from: inSheet ? 'picker' : undefined })}
        >
          <span className={cx(s.pickText, s.bold)}>{branch?.name ?? t('branch')}</span>
          <IconChevronDown size={20} />
        </button>
        <div style={{ display: 'flex', marginTop: 8 }}>
          <SearchField value={query} onChange={setQuery} />
        </div>
      </div>
      <div className={s.pickList}>
        {groups.map(({ lumg, lines }) => (
          <section key={lumg.id}>
            <div className={s.pickGroup}>{lumg.name}</div>
            {lines.map(({ line, calc }) => (
              <button
                key={`${line.kind}${line.id}`}
                type="button"
                className={cx(s.pick, line.id === lineId && s.pickOn)}
                aria-pressed={line.id === lineId}
                onClick={() => onPick(line)}
              >
                <span className={s.pickText}>
                  {line.name}
                  {calc && <span className={s.pickNote}>{calc}</span>}
                </span>
                {line.kind !== 'physical' && (
                  <span className={s.tag}>{t(line.kind === 'dpd' ? 'mDpd' : 'mVirtual')}</span>
                )}
                {line.id === lineId && <IconCheck size={20} />}
              </button>
            ))}
          </section>
        ))}
        {groups.length === 0 && (
          <StateMessage icon={<IconSearch size={40} stroke={1.5} />} title={t('nothingFound')}>
            {!q && t('mNoLinesInBranch')}
          </StateMessage>
        )}
      </div>
    </>
  )
}

/** The list of branches; `onPicked` runs after the choice is stored. */
export function useBranchContent(
  branches: { id: number; name: string }[],
  onPicked: () => void,
): SheetContent {
  const { t } = useLanguage()
  const { branchId, setBranchId } = useSelectionStore()
  return {
    title: t('branch'),
    body: branches.map((b) => (
      <Pick
        key={b.id}
        on={b.id === branchId}
        onClick={() => {
          setBranchId(b.id)
          onPicked()
        }}
      >
        {b.name}
      </Pick>
    )),
  }
}
