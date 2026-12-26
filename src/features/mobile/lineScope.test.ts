import { describe, expect, it } from 'vitest'
import type { ScopeIds } from '@/api/notify'
import {
  chosenLines,
  knownScope,
  sameScope,
  tapOn,
  tidyScope,
  toggleNode,
  withTaps,
  type ScopeBranch,
} from './lineScope'

const line = (id: number) => ({ id, name: `Л${id}`, calc: 'О' })
const TREE: ScopeBranch[] = [
  {
    id: 1,
    name: 'Ф1',
    lumgs: [
      { id: 10, name: 'Г10', lines: [line(101), line(102)] },
      { id: 11, name: 'Г11', lines: [line(111)] },
    ],
  },
  { id: 2, name: 'Ф2', lumgs: [{ id: 20, name: 'Г20', lines: [line(201)] }] },
]
const [branch, other] = TREE
const [lumg] = branch.lumgs
const scope = (p: Partial<ScopeIds>): ScopeIds => ({
  branch_ids: [],
  lumg_ids: [],
  line_ids: [],
  ...p,
})
const lines = (s: ScopeIds) => [...chosenLines(TREE, s)].sort()

describe('a choice of lines', () => {
  it('comes to the lines of everything in it, each once', () => {
    expect(lines(scope({ branch_ids: [1], lumg_ids: [10], line_ids: [101, 201] }))).toEqual([
      101, 102, 111, 201,
    ])
  })

  it('unticking a line of a whole branch leaves the other ЛУМГ whole', () => {
    const next = toggleNode(scope({ branch_ids: [1, 2] }), {
      kind: 'line',
      branch,
      lumg,
      line: lumg.lines[0],
    })
    expect(next).toEqual({
      broken: 'branch',
      scope: { branch_ids: [2], lumg_ids: [11], line_ids: [102] },
    })
  })

  it('unticking a ЛУМГ of a whole branch leaves the rest', () => {
    const next = toggleNode(scope({ branch_ids: [1] }), { kind: 'lumg', branch, lumg })
    expect(next).toEqual({ broken: 'branch', scope: scope({ lumg_ids: [11] }) })
  })

  it('unticking a line of a whole ЛУМГ says that the ЛУМГ is no longer whole', () => {
    const node = { kind: 'line', branch, lumg, line: lumg.lines[1] } as const
    const next = toggleNode(scope({ lumg_ids: [10] }), node)
    expect(next).toEqual({ broken: 'lumg', scope: scope({ line_ids: [101] }) })
    // Ticked again it is a line of its own: the whole ЛУМГ is chosen as such only.
    const again = toggleNode(next.scope, node)
    expect(again).toEqual({ broken: null, scope: scope({ line_ids: [101, 102] }) })
  })

  it('ticking something whole takes the place of its parts and of nothing else', () => {
    const parts = scope({ lumg_ids: [11, 20], line_ids: [101] })
    expect(toggleNode(parts, { kind: 'branch', branch }).scope).toEqual(
      scope({ branch_ids: [1], lumg_ids: [20] }),
    )
    expect(toggleNode(parts, { kind: 'lumg', branch, lumg }).scope).toEqual(
      scope({ lumg_ids: [11, 20, 10] }),
    )
    expect(toggleNode(scope({ branch_ids: [2] }), { kind: 'branch', branch: other }).scope).toEqual(
      scope({}),
    )
  })

  it('is tidied of what is chosen twice, but keeps what the tree does not know', () => {
    const messy = scope({ branch_ids: [1], lumg_ids: [10, 20, 99], line_ids: [111, 201, 999] })
    expect(tidyScope(TREE, messy)).toEqual({
      branch_ids: [1],
      lumg_ids: [20, 99],
      line_ids: [999],
    })
  })

  it('loses the lines no longer in the tree, once the tree is known to be complete', () => {
    const old = scope({ branch_ids: [2, 9], lumg_ids: [10, 99], line_ids: [111, 999] })
    // Whole ones stay: only the server knows whether they are gone or just empty.
    expect(knownScope(TREE, old)).toEqual({ ...old, line_ids: [111] })
    // Each kind counts on its own.
    expect(knownScope(TREE, scope({ line_ids: [1, 10] }))).toEqual(scope({}))
  })

  it('keeps an empty ЛУМГ through tidying and taps', () => {
    const empty = tidyScope(TREE, knownScope(TREE, scope({ lumg_ids: [12], line_ids: [201] })))
    expect(empty).toEqual(scope({ lumg_ids: [12], line_ids: [201] }))
    expect(withTaps(TREE, empty, [{ kind: 'line', id: 201, on: false }])).toEqual(
      scope({ lumg_ids: [12] }),
    )
  })

  it('taps hold for a choice changed under them', () => {
    const line = { kind: 'line', branch, lumg, line: lumg.lines[0] } as const
    const taps = [tapOn(scope({ branch_ids: [1, 2] }), line)]
    expect(taps).toEqual([{ kind: 'line', id: 101, on: false }])
    expect(withTaps(TREE, scope({ branch_ids: [1] }), taps)).toEqual(
      scope({ lumg_ids: [11], line_ids: [102] }),
    )
    // Already so: a tap never turns into its opposite.
    expect(withTaps(TREE, scope({ line_ids: [102] }), taps)).toEqual(scope({ line_ids: [102] }))
    expect(withTaps(TREE, scope({ line_ids: [102] }), [{ kind: 'line', id: 999, on: true }])).toEqual(
      scope({ line_ids: [102] }),
    )
  })

  it('is the same in any order', () => {
    expect(sameScope(scope({ line_ids: [2, 10] }), scope({ line_ids: [10, 2] }))).toBe(true)
    expect(sameScope(scope({ line_ids: [2] }), scope({ lumg_ids: [2] }))).toBe(false)
  })
})
