import { useEffect, useMemo } from 'react'
import {
  useTreeData,
  useTreeFailedKinds,
  type TreeBranch,
  type TreeLine,
} from '@/features/archive/useTreeData'
import { useSelectionStore, type LineMeta } from '@/store/selectionStore'

function findLine(tree: TreeBranch[] | undefined, id: number): TreeLine | undefined {
  for (const branch of tree ?? []) {
    for (const lumg of branch.lumgs) {
      const lines = [...lumg.calcs.flatMap((c) => c.lines), ...lumg.virtualLines, ...lumg.dpdLines]
      const found = lines.find((l) => l.id === id)
      if (found) return found
    }
  }
  return undefined
}

/**
 * The line of the address, or the one selected last when the address names
 * none, with what its archive needs to know about it.
 *
 * The stored description opens the archive at once, but it is a copy from the
 * last visit: an administrator may have renamed the line, changed its units or
 * removed it. The tree loads behind it and has the last word.
 */
export function useArchiveLine(param: string | null) {
  const { lineId: storedId, lineMeta, selectLine } = useSelectionStore()
  const asked = param && /^\d+$/.test(param) ? Number(param) : null
  const id = asked ?? storedId
  // `name` is absent in selections persisted by old builds.
  const stored: LineMeta | null = id != null && id === storedId && lineMeta?.name ? lineMeta : null

  const tree = useTreeData()
  const failedKinds = useTreeFailedKinds()
  const found = useMemo(
    () => (id == null ? undefined : findLine(tree.data, id)),
    [tree.data, id],
  )

  // Absent from the tree is not yet gone: the kind of the line may have failed
  // to load, or the tree may be a cached one from before the line was added.
  const absent = !!stored && !!tree.data && !found && !failedKinds?.includes(stored.kind)
  const gone = absent && !tree.error && tree.isFetchedAfterMount && !tree.isFetching
  const askAgain =
    absent && !tree.error && !tree.isFetchedAfterMount && tree.fetchStatus === 'idle'
  const { refetch } = tree
  useEffect(() => {
    if (askAgain) void refetch()
  }, [askAgain, refetch])
  useEffect(() => {
    if (gone) selectLine(null, null)
  }, [gone, selectLine])

  // The desktop interface opens whatever line is selected here, so it gets the
  // corrected description too.
  const outdated = !!found && JSON.stringify(found.meta) !== JSON.stringify(stored)
  useEffect(() => {
    if (found && outdated) selectLine(found.id, found.meta)
  }, [found, outdated, selectLine])

  const meta = found?.meta ?? (gone ? null : stored)
  return { id: meta ? id : null, meta, tree }
}
