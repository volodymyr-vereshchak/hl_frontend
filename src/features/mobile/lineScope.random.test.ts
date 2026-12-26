/**
 * The choice of lines over random trees and random taps, against a plain model:
 * which lines the server makes of a choice (`resolve_line_ids`).
 */
import { describe, expect, it, vi } from 'vitest'
import type { ScopeIds } from '@/api/notify'
import {
  branchLines,
  chosenLines,
  sameScope,
  tidyScope,
  toggleNode,
  type ScopeBranch,
  type ScopeNode,
} from './lineScope'

// Seconds of plain computing: more on a busy machine.
vi.setConfig({ testTimeout: 30_000 })

/** Repeatable random numbers (mulberry32): a failure names its seed. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
type Rnd = () => number
const upTo = (rnd: Rnd, n: number) => Math.floor(rnd() * n)
const some = (rnd: Rnd, ids: number[], p: number) => ids.filter(() => rnd() < p)

/** Branch, ЛУМГ and line ids overlap on purpose: each kind counts on its own. */
function randomTree(rnd: Rnd): ScopeBranch[] {
  let lumgId = 0
  let lineId = 0
  return Array.from({ length: 1 + upTo(rnd, 4) }, (_, b) => ({
    id: b + 1,
    name: `Ф${b}`,
    lumgs: Array.from({ length: 1 + upTo(rnd, 4) }, () => ({
      id: ++lumgId,
      name: 'Г',
      lines: Array.from({ length: 1 + upTo(rnd, 5) }, () => ({
        id: ++lineId,
        name: 'Л',
        calc: 'О',
      })),
    })),
  }))
}
const lumgsOf = (tree: ScopeBranch[]) => tree.flatMap((b) => b.lumgs)
const linesOf = (tree: ScopeBranch[]) => tree.flatMap(branchLines)
/** Anything the server may hold, the same thing several times over included. */
const randomScope = (rnd: Rnd, tree: ScopeBranch[]): ScopeIds => ({
  branch_ids: some(
    rnd,
    tree.map((b) => b.id),
    0.3,
  ),
  lumg_ids: some(
    rnd,
    lumgsOf(tree).map((g) => g.id),
    0.3,
  ),
  line_ids: some(
    rnd,
    linesOf(tree).map((l) => l.id),
    0.3,
  ),
})
function randomNode(rnd: Rnd, tree: ScopeBranch[]): ScopeNode {
  const branch = tree[upTo(rnd, tree.length)]
  const lumg = branch.lumgs[upTo(rnd, branch.lumgs.length)]
  const line = lumg.lines[upTo(rnd, lumg.lines.length)]
  const kind = rnd()
  if (kind < 0.2) return { kind: 'branch', branch }
  return kind < 0.45 ? { kind: 'lumg', branch, lumg } : { kind: 'line', branch, lumg, line }
}
/** What the server makes of the choice, written the other way round. */
const served = (tree: ScopeBranch[], s: ScopeIds) =>
  tree
    .flatMap((b) => b.lumgs.flatMap((g) => g.lines.map((l) => ({ b, g, l }))))
    .filter(
      ({ b, g, l }) =>
        s.branch_ids.includes(b.id) || s.lumg_ids.includes(g.id) || s.line_ids.includes(l.id),
    )
    .map(({ l }) => l.id)
const sorted = (ids: Iterable<number>) => [...ids].sort((a, b) => a - b)
const under = (n: ScopeNode) =>
  (n.kind === 'line' ? [n.line] : n.kind === 'lumg' ? n.lumg.lines : branchLines(n.branch)).map(
    (l) => l.id,
  )
const isWhole = (s: ScopeIds, n: ScopeNode) =>
  s.branch_ids.includes(n.branch.id) ||
  (n.kind !== 'branch' && s.lumg_ids.includes(n.lumg.id)) ||
  (n.kind === 'line' && s.line_ids.includes(n.line.id))

const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1)

describe('over random trees', () => {
  it('tidying changes neither the lines nor what is chosen whole', () => {
    for (const seed of SEEDS) {
      const rnd = random(seed)
      const tree = randomTree(rnd)
      const scope = randomScope(rnd, tree)
      const tidy = tidyScope(tree, scope)
      expect(sorted(chosenLines(tree, tidy)), `seed ${seed}`).toEqual(sorted(served(tree, scope)))
      expect(tidyScope(tree, tidy), `seed ${seed}`).toEqual(tidy)
      for (const branch of tree)
        for (const lumg of branch.lumgs) {
          const node: ScopeNode = { kind: 'lumg', branch, lumg }
          expect(isWhole(tidy, node), `seed ${seed}`).toBe(isWhole(scope, node))
        }
    }
  })

  it('a tap changes what was tapped, and nothing else', () => {
    for (const seed of SEEDS) {
      const rnd = random(seed)
      const tree = randomTree(rnd)
      // Of a branch or a line the tree does not show.
      const hidden = { lumg: 900, line: 901 }
      let scope = tidyScope(tree, randomScope(rnd, tree))
      scope = {
        ...scope,
        lumg_ids: [...scope.lumg_ids, hidden.lumg],
        line_ids: [...scope.line_ids, hidden.line],
      }
      for (let step = 0; step < 25; step++) {
        const node = randomNode(rnd, tree)
        const where = `seed ${seed}, step ${step}`
        const on = !isWhole(scope, node)
        const before = new Set(served(tree, scope))
        const { scope: next, broken } = toggleNode(scope, node)

        const expected = new Set(before)
        for (const id of under(node))
          if (on) expected.add(id)
          else expected.delete(id)
        expect(sorted(served(tree, next)), where).toEqual(sorted(expected))
        expect(isWhole(next, node), where).toBe(on)
        // Already tidy, or "unsaved changes" would be seen where there are none.
        expect(tidyScope(tree, next), where).toEqual(next)
        for (const ids of [next.branch_ids, next.lumg_ids, next.line_ids])
          expect(new Set(ids).size, where).toBe(ids.length)
        expect(next.lumg_ids, where).toContain(hidden.lumg)
        expect(next.line_ids, where).toContain(hidden.line)

        // Every other ЛУМГ is as whole as it was, and the note is there if one is not.
        for (const branch of tree)
          for (const lumg of branch.lumgs) {
            if (node.branch === branch && (node.kind === 'branch' || node.lumg === lumg)) continue
            const other: ScopeNode = { kind: 'lumg', branch, lumg }
            expect(isWhole(next, other), where).toBe(isWhole(scope, other))
          }
        const lost =
          node.kind !== 'branch' && scope.branch_ids.includes(node.branch.id)
            ? 'branch'
            : node.kind === 'line' && scope.lumg_ids.includes(node.lumg.id)
              ? 'lumg'
              : null
        expect(broken, where).toBe(lost)
        scope = next
      }
    }
  })

  it('two taps on a line, or on a ЛУМГ of a branch not chosen whole, bring the lines back', () => {
    for (const seed of SEEDS) {
      const rnd = random(seed)
      const tree = randomTree(rnd)
      const scope = tidyScope(tree, randomScope(rnd, tree))
      const branch = tree[0]
      const [lumg] = branch.lumgs
      const line: ScopeNode = { kind: 'line', branch, lumg, line: lumg.lines[0] }
      const twice = toggleNode(toggleNode(scope, line).scope, line).scope
      expect(sorted(served(tree, twice)), `seed ${seed}`).toEqual(sorted(served(tree, scope)))
      if (!isWhole(scope, line)) expect(sameScope(twice, scope), `seed ${seed}`).toBe(true)
    }
  })
})
