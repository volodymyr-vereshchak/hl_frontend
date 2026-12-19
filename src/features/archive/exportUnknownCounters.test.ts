/**
 * Excel and counters: a dash only where a counter failed to load, and the
 * note only then. Zero stays a number, and lines without counters stay empty.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ArchiveRow } from '@/api/entities'
import { getArchiveColumns } from '@/domain/archiveColumns'
import { countersUnknown } from '@/domain/counters'
import { writeSheet } from '@/lib/xlsx'
import { exportArchiveToExcel } from './exportArchive'

vi.mock('@/lib/xlsx', async (original) => ({
  ...(await original<typeof import('@/lib/xlsx')>()),
  writeSheet: vi.fn(async () => true),
}))
beforeEach(() => vi.mocked(writeSheet).mockClear())

const columns = (kind: 'physical' | 'dpd') =>
  getArchiveColumns({
    archiveType: 'daily',
    isDpdLine: kind === 'dpd',
    lineUnits: {},
    pressureUnit: 'кгс/см²',
    dpUnit: 'кгс/м²',
    t: (k) => k,
  })
const sheet = () => vi.mocked(writeSheet).mock.calls[0][2] as unknown[][]
const exported = (rows: ArchiveRow[], kind: 'physical' | 'dpd' = 'physical') => {
  const cols = columns(kind)
  const note = countersUnknown(rows) ? 'NOTE' : undefined
  exportArchiveToExcel(rows, cols, 'daily', 'file', note)
  const at = (key: string) => cols.findIndex((c) => c.key === key)
  return { body: sheet().slice(1), at }
}

describe('counters in Excel', () => {
  it('stay numbers, zero included, when both loaded', () => {
    const { body, at } = exported([
      { period: '2026-12-14', volume: 5, edit_counts: 0, sys_counts: 0 },
      { period: '2026-12-15', volume: 5, edit_counts: 2, sys_counts: 1 },
    ])
    expect(body.map((r) => [r[at('edit_counts')], r[at('sys_counts')]])).toEqual([
      [0, 0],
      [2, 1],
    ])
    expect(body.flat()).not.toContain('—')
    expect(body).toHaveLength(2)
  })

  it('are a dash on every row of the one that failed, with a note under the table', () => {
    const { body, at } = exported([
      { period: '2026-12-14', volume: 5, edit_counts: 3, sys_counts: null },
      { period: '2026-12-15', volume: 5, edit_counts: 0, sys_counts: null },
    ])
    expect(body.slice(0, 2).map((r) => [r[at('edit_counts')], r[at('sys_counts')]])).toEqual([
      [3, '—'],
      [0, '—'],
    ])
    expect(body.slice(2)).toEqual([[], ['NOTE']])
  })

  it('leave other empty values without a dash', () => {
    const { body, at } = exported([
      {
        period: '2026-12-15',
        volume: 5,
        temperature: null as never,
        edit_counts: 1,
        sys_counts: 1,
      },
    ])
    expect(body[0][at('temperature')]).not.toBe('—')
  })

  it('do not appear for a ДПД line, which has none', () => {
    const { body } = exported(
      [{ period: '2026-12-15', volume: 5, pressure: 1, temperature: 2 }],
      'dpd',
    )
    expect(body).toEqual([['2026-12-15', 5, 1, 2]])
  })
})
