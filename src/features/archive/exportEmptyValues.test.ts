/** Missing values in the desktop Excel export: an empty cell, never a 0. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getArchiveColumns } from '@/domain/archiveColumns'
import { writeSheet } from '@/lib/xlsx'
import { exportArchiveToExcel, exportWithEnterpriseBreakdown, valueCell } from './exportArchive'

vi.mock('@/lib/xlsx', async (original) => ({
  ...(await original<typeof import('@/lib/xlsx')>()),
  writeSheet: vi.fn(async () => true),
}))
vi.mock('@/domain/enterpriseVolumes', async (original) => ({
  ...(await original<typeof import('@/domain/enterpriseVolumes')>()),
  getEnterpriseFetchFn: () => async () => [],
}))

const columns = getArchiveColumns({
  archiveType: 'daily',
  lineUnits: {},
  pressureUnit: 'кгс/см²',
  dpUnit: 'кгс/м²',
  t: (k) => k,
})
const at = (key: string) => columns.findIndex((c) => c.key === key)
const rows = [
  // A real zero, a missing value of every kind, and failed counters.
  { period: '2026-12-15', volume: 0, pressure: null, temperature: undefined, density: '', edit_counts: null, sys_counts: 0 },
  { period: '2026-12-16', volume: null, pressure: 3.2, temperature: 0, density: 0.718, edit_counts: 2, sys_counts: 1 },
]
const written = () => vi.mocked(writeSheet).mock.calls.at(-1)![2]

beforeEach(() => vi.mocked(writeSheet).mockClear())

describe('valueCell', () => {
  it('keeps a 0 and leaves a missing value empty', () => {
    expect(valueCell('pressure', 0)).toBe(0)
    expect(valueCell('pressure', '0')).toBe(0)
    expect(valueCell('pressure', null)).toBeNull()
    expect(valueCell('pressure', undefined)).toBeNull()
    expect(valueCell('pressure', '')).toBeNull()
    expect(valueCell('edit_counts', null)).toBe('—')
    expect(valueCell('edit_counts', undefined)).toBeNull()
    // The marker the user has not decided on yet goes out as it is.
    expect(valueCell('pressure', 1.4e-45)).toBe(1.4e-45)
  })
})

describe('the archive export', () => {
  it('writes empty cells for missing values and 0 for a real zero', () => {
    exportArchiveToExcel(rows as never, columns, 'daily', 'f', 'NOTE')
    const [, a, b] = written()
    expect(a[at('volume')]).toBe(0)
    expect(a[at('pressure')]).toBeNull()
    expect(a[at('temperature')]).toBeNull()
    expect(a[at('density')]).toBeNull()
    expect(a[at('edit_counts')]).toBe('—')
    expect(a[at('sys_counts')]).toBe(0)
    expect(b[at('volume')]).toBeNull()
    expect(b[at('temperature')]).toBe(0)
    expect(written().at(-1)).toEqual(['NOTE'])
  })

  it('does the same with the enterprise breakdown, and has no net without a volume', async () => {
    const range = { fromDate: '2026-12-15', toDate: '2026-12-16' }
    await exportWithEnterpriseBreakdown(rows as never, columns, 'daily', 'f', 1, false, range, 'NOTE')
    await vi.waitFor(() => expect(writeSheet).toHaveBeenCalled())
    const [, a, b] = written()
    // Net and the enterprise total are inserted right after the volume.
    const pos = (key: string) => (at(key) <= at('volume') ? at(key) : at(key) + 2)
    expect(a[pos('volume')]).toBe(0)
    expect(a[pos('pressure')]).toBeNull()
    expect(a[pos('density')]).toBeNull()
    expect(a[pos('edit_counts')]).toBe('—')
    expect(b[pos('temperature')]).toBe(0)
    const net = at('volume') + 1
    expect(a[net]).toBe(0)
    expect(b[net]).toBeNull()
    expect(written().at(-1)).toEqual(['NOTE'])
  })
})
