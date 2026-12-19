/**
 * The workbook SheetJS really builds from an export: an empty value leaves its
 * cell out without moving the next one, numbers stay numbers, and a column
 * total over the file adds up only what is there.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as XLSX from 'xlsx'
import type { ArchiveRow } from '@/api/entities'
import { getArchiveColumns } from '@/domain/archiveColumns'
import { exportArchiveToExcel } from './exportArchive'

const books = vi.hoisted(() => [] as unknown[])
vi.mock('xlsx', async (original) => {
  const real = await original<typeof import('xlsx')>()
  return { ...real, writeFile: (wb: unknown) => void books.push(wb) }
})
beforeEach(() => {
  books.length = 0
})

const columns = getArchiveColumns({
  archiveType: 'daily',
  lineUnits: {},
  pressureUnit: 'кгс/см²',
  dpUnit: 'кгс/м²',
  t: (k) => k,
})
const col = (key: string) => XLSX.utils.encode_col(columns.findIndex((c) => c.key === key))

async function sheetOf(rows: ArchiveRow[], note?: string) {
  exportArchiveToExcel(rows, columns, 'daily', 'f', note)
  await vi.waitFor(() => expect(books).toHaveLength(1))
  const wb = books[0] as XLSX.WorkBook
  return wb.Sheets[wb.SheetNames[0]]
}

const rows: ArchiveRow[] = [
  {
    period: '2026-12-14',
    volume: 10.5,
    pressure: 3,
    temperature: 0,
    density: 0.7,
    edit_counts: 1,
    sys_counts: 0,
  },
  {
    period: '2026-12-15',
    volume: null as never,
    pressure: null as never,
    temperature: 5,
    density: 0.71,
    edit_counts: null as never,
    sys_counts: 2,
  },
  {
    period: '2026-12-16',
    volume: 0,
    pressure: 4,
    temperature: '' as never,
    density: 0.72,
    edit_counts: 3,
    sys_counts: 1,
  },
]

describe('the written sheet', () => {
  it('leaves an empty value out and keeps every other cell in its column', async () => {
    const ws = await sheetOf(rows)
    expect(ws[`${col('volume')}3`]).toBeUndefined()
    expect(ws[`${col('pressure')}3`]).toBeUndefined()
    expect(ws[`${col('temperature')}4`]).toBeUndefined()
    // The neighbours of the holes are where they belong.
    expect(ws[`${col('temperature')}3`]).toMatchObject({ t: 'n', v: 5 })
    expect(ws[`${col('density')}3`]).toMatchObject({ t: 'n', v: 0.71 })
    expect(ws[`${col('density')}4`]).toMatchObject({ t: 'n', v: 0.72 })
    expect(ws.A3).toMatchObject({ t: 's', v: '2026-12-15' })
    expect(ws['!ref']).toBe(`A1:${XLSX.utils.encode_col(columns.length - 1)}4`)
  })

  it('keeps numbers numeric, a real 0 included, and a failed counter as text', async () => {
    const ws = await sheetOf(rows, 'NOTE')
    expect(ws[`${col('volume')}2`]).toMatchObject({ t: 'n', v: 10.5 })
    expect(ws[`${col('volume')}4`]).toMatchObject({ t: 'n', v: 0 })
    expect(ws[`${col('temperature')}2`]).toMatchObject({ t: 'n', v: 0 })
    expect(ws[`${col('edit_counts')}3`]).toMatchObject({ t: 's', v: '—' })
    expect(ws[`${col('sys_counts')}2`]).toMatchObject({ t: 'n', v: 0 })
    // An empty row, then the note.
    expect(ws.A5).toBeUndefined()
    expect(ws.A6).toMatchObject({ t: 's', v: 'NOTE' })
  })

  it('gives a column total and count of only the values that are there', async () => {
    const ws = await sheetOf(rows)
    const data = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: true }).slice(1)
    const values = (key: string) =>
      data
        .map((r) => r[columns.findIndex((c) => c.key === key)])
        .filter((v) => typeof v === 'number')
    // What SUM and COUNT in Excel see: numeric cells only.
    expect(values('volume')).toEqual([10.5, 0])
    expect(values('pressure')).toEqual([3, 4])
    expect(values('temperature')).toEqual([0, 5])
    expect(values('edit_counts')).toEqual([1, 3])
  })
})
