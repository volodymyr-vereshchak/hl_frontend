import { expect, it } from 'vitest'
import { isStaleLag, lineLagMs } from './lineLag'

const at = (h: number) => new Date(2026, 11, 16, h)

it('measures a line against the branch, and calls only a real lag stale', () => {
  expect(lineLagMs(at(12), at(12))).toBe(0)
  expect(isStaleLag(lineLagMs(at(12), at(12)))).toBe(false)
  expect(isStaleLag(lineLagMs(at(12), at(2)))).toBe(true)
})
