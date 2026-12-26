/**
 * A choice of lines for the alarms: whole branches, whole ЛУМГ and single
 * lines. A whole one also takes in the lines added to it later, which is why
 * it is kept as such and never as a list of its lines.
 */
import type { ScopeIds } from '@/api/notify'
import type { TreeBranch } from '@/features/archive/useTreeData'

export interface ScopeLine {
  id: number
  name: string
  calc: string
}
export interface ScopeLumg {
  id: number
  name: string
  lines: ScopeLine[]
}
export interface ScopeBranch {
  id: number
  name: string
  lumgs: ScopeLumg[]
}

/** Physical lines only: the others have no archive of alarms. */
export function scopeTree(tree: TreeBranch[]): ScopeBranch[] {
  return tree
    .map((b) => ({
      id: b.id,
      name: b.name,
      lumgs: b.lumgs
        .map((g) => ({
          id: g.id,
          name: g.name,
          lines: g.calcs.flatMap((c) =>
            c.lines.map((l) => ({ id: l.id, name: l.name, calc: c.name })),
          ),
        }))
        .filter((g) => g.lines.length > 0),
    }))
    .filter((b) => b.lumgs.length > 0)
}

export const branchLines = (b: ScopeBranch) => b.lumgs.flatMap((g) => g.lines)

export interface Whole {
  branch: boolean
  lumg: boolean
}

/** Whether the ЛУМГ is in the choice as a whole, and through what. */
export const wholeOf = (scope: ScopeIds, b: ScopeBranch, g: ScopeLumg): Whole => ({
  branch: scope.branch_ids.includes(b.id),
  lumg: scope.lumg_ids.includes(g.id),
})

/** The lines of the tree the choice comes to. */
export function chosenLines(tree: ScopeBranch[], scope: ScopeIds): Set<number> {
  const branches = new Set(scope.branch_ids)
  const lumgs = new Set(scope.lumg_ids)
  const lines = new Set(scope.line_ids)
  const out = new Set<number>()
  for (const b of tree)
    for (const g of b.lumgs)
      for (const l of g.lines)
        if (branches.has(b.id) || lumgs.has(g.id) || lines.has(l.id)) out.add(l.id)
  return out
}

/** Without what a larger part of the same choice already covers. */
export function tidyScope(tree: ScopeBranch[], scope: ScopeIds): ScopeIds {
  const covered = { lumgs: new Set<number>(), lines: new Set<number>() }
  for (const b of tree) {
    const whole = scope.branch_ids.includes(b.id)
    for (const g of b.lumgs) {
      if (whole) covered.lumgs.add(g.id)
      if (whole || scope.lumg_ids.includes(g.id)) g.lines.forEach((l) => covered.lines.add(l.id))
    }
  }
  return {
    branch_ids: scope.branch_ids,
    lumg_ids: scope.lumg_ids.filter((id) => !covered.lumgs.has(id)),
    line_ids: scope.line_ids.filter((id) => !covered.lines.has(id)),
  }
}

/**
 * Without the lines the tree does not have. Of a complete and recent tree only.
 * A branch or a ЛУМГ stays: one without lines today is not in the tree either,
 * and its later lines are to be followed.
 */
export function knownScope(tree: ScopeBranch[], scope: ScopeIds): ScopeIds {
  const lines = new Set(tree.flatMap(branchLines).map((l) => l.id))
  return { ...scope, line_ids: scope.line_ids.filter((id) => lines.has(id)) }
}

export type ScopeNode =
  | { kind: 'branch'; branch: ScopeBranch }
  | { kind: 'lumg'; branch: ScopeBranch; lumg: ScopeLumg }
  | { kind: 'line'; branch: ScopeBranch; lumg: ScopeLumg; line: ScopeLine }

const without = (ids: number[], drop: number[]) => ids.filter((id) => !drop.includes(id))
const flip = (ids: number[], id: number) =>
  ids.includes(id) ? without(ids, [id]) : [...ids, id]

/**
 * Ticks or unticks a part of a tidy choice. Unticking inside a whole branch
 * (or ЛУМГ) breaks it up into its other parts; `broken` says which one was, as
 * its later lines will no longer join by themselves.
 */
export function toggleNode(
  scope: ScopeIds,
  node: ScopeNode,
): { scope: ScopeIds; broken: 'branch' | 'lumg' | null } {
  const { branch } = node
  let { branch_ids, lumg_ids, line_ids } = scope
  if (node.kind === 'branch') {
    return {
      broken: null,
      scope: {
        branch_ids: flip(branch_ids, branch.id),
        lumg_ids: without(lumg_ids, branch.lumgs.map((g) => g.id)),
        line_ids: without(line_ids, branchLines(branch).map((l) => l.id)),
      },
    }
  }
  const { lumg } = node
  let broken: 'branch' | 'lumg' | null = null
  if (branch_ids.includes(branch.id)) {
    branch_ids = without(branch_ids, [branch.id])
    lumg_ids = [...lumg_ids, ...branch.lumgs.map((g) => g.id)]
    broken = 'branch'
  }
  if (node.kind === 'lumg') {
    lumg_ids = flip(lumg_ids, lumg.id)
    line_ids = without(line_ids, lumg.lines.map((l) => l.id))
  } else {
    if (lumg_ids.includes(lumg.id)) {
      lumg_ids = without(lumg_ids, [lumg.id])
      line_ids = [...line_ids, ...lumg.lines.map((l) => l.id)]
      broken ??= 'lumg'
    }
    line_ids = flip(line_ids, node.line.id)
  }
  return { scope: { branch_ids, lumg_ids, line_ids }, broken }
}

/** A tap on a part of the tree: what it was on, and whether it was to be chosen. */
export interface Tap {
  kind: ScopeNode['kind']
  id: number
  on: boolean
}

const isWhole = (scope: ScopeIds, n: ScopeNode) =>
  scope.branch_ids.includes(n.branch.id) ||
  (n.kind !== 'branch' && scope.lumg_ids.includes(n.lumg.id)) ||
  (n.kind === 'line' && scope.line_ids.includes(n.line.id))

export const tapOn = (scope: ScopeIds, node: ScopeNode): Tap => ({
  kind: node.kind,
  id: node.kind === 'branch' ? node.branch.id : node.kind === 'lumg' ? node.lumg.id : node.line.id,
  on: !isWhole(scope, node),
})

function findNode(tree: ScopeBranch[], { kind, id }: Tap): ScopeNode | null {
  for (const branch of tree) {
    if (kind === 'branch' && branch.id === id) return { kind, branch }
    for (const lumg of branch.lumgs) {
      if (kind === 'lumg' && lumg.id === id) return { kind, branch, lumg }
      const line = kind === 'line' && lumg.lines.find((l) => l.id === id)
      if (line) return { kind: 'line', branch, lumg, line }
    }
  }
  return null
}

/** The taps made on a choice, which may have become another one since. */
export function withTaps(tree: ScopeBranch[], scope: ScopeIds, taps: Tap[]): ScopeIds {
  return taps.reduce((now, tap) => {
    const node = findNode(tree, tap)
    return node && isWhole(now, node) !== tap.on ? toggleNode(now, node).scope : now
  }, scope)
}

export function sameScope(a: ScopeIds, b: ScopeIds): boolean {
  const key = (s: ScopeIds) =>
    JSON.stringify([s.branch_ids, s.lumg_ids, s.line_ids].map((ids) => [...ids].sort((x, y) => x - y)))
  return key(a) === key(b)
}
