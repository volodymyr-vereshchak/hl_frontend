import { expect, it } from 'vitest'
import { columnValues, fold } from './aggregate'

it('leaves missing values out of the folds and keeps a real zero', () => {
  const rows = [{ p: 4 }, { p: null }, { p: undefined }, { p: '' }, {}, { p: 0 }]
  expect(columnValues(rows, 'p')).toEqual([4, 0])
  expect(fold(columnValues(rows, 'p'), 'avg')).toBe(2)
  expect(fold(columnValues([{ p: null }], 'p'), 'min')).toBeNull()
})
