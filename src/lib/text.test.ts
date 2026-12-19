import { describe, expect, it } from 'vitest'
import { fill, plural } from './text'

describe('fill', () => {
  it('replaces the placeholders it has values for', () => {
    expect(fill('{n} з {total} {x}', { n: 1, total: 2 })).toBe('1 з 2 {x}')
  })
})

describe('plural', () => {
  it('follows the Slavic rule', () => {
    const form = (n: number) => plural(n, 'лінія|лінії|ліній')
    expect([1, 21, 101].map(form)).toEqual(['лінія', 'лінія', 'лінія'])
    expect([2, 4, 23].map(form)).toEqual(['лінії', 'лінії', 'лінії'])
    expect([0, 5, 11, 12, 14, 111, 112].map(form)).toEqual(Array(7).fill('ліній'))
  })
})
