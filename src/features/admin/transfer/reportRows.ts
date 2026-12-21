/** The lists of a report, grouped by type and searched by name. */
import type { BranchImportReport, TransferFieldChange } from '@/api/admin'
import { ENTITIES, isSecret, type ModelNames, type Translate, valueText } from './transferText'

export interface ReportRow {
  label: string
  /** Only of a changed row. */
  how?: string
  fields?: TransferFieldChange[]
  /** What the search looks through, in lower case. */
  text: string
}

export type SectionId = 'changed' | 'created' | 'removed' | 'localOnly'

export interface ReportGroup {
  entity: string
  /** As counted by the server; more than the rows listed for a created tree. */
  total: number
  rows: ReportRow[]
}

export interface ReportSection {
  id: SectionId
  total: number
  groups: ReportGroup[]
}

const place = (entity: string) => {
  const i = ENTITIES.indexOf(entity)
  return i < 0 ? ENTITIES.length : i
}
export const inOrder = (entities: Iterable<string>) =>
  [...new Set(entities)].sort((a, b) => place(a) - place(b) || (a < b ? -1 : 1))

function section(
  id: SectionId,
  rows: { entity: string; row: ReportRow }[],
  counts?: Record<string, number>,
): ReportSection {
  const byEntity = new Map<string, ReportRow[]>()
  for (const { entity, row } of rows) {
    const list = byEntity.get(entity)
    if (list) list.push(row)
    else byEntity.set(entity, [row])
  }
  const groups = inOrder([...byEntity.keys(), ...Object.keys(counts ?? {})]).map((entity) => {
    const list = byEntity.get(entity) ?? []
    return { entity, total: Math.max(counts?.[entity] ?? 0, list.length), rows: list }
  })
  return { id, groups, total: groups.reduce((n, g) => n + g.total, 0) }
}

export function reportSections(
  report: BranchImportReport,
  t: Translate,
  models: ModelNames,
): ReportSection[] {
  const named = (r: { entity: string; label: string }) => ({
    entity: r.entity,
    row: { label: r.label, text: r.label.toLowerCase() },
  })
  const sections = [
    section(
      'changed',
      report.changes.map((c) => ({
        entity: c.entity,
        row: {
          label: c.label,
          how: c.matched_by,
          fields: c.fields,
          // The old name too: it is the one an administrator remembers.
          text: [
            c.label,
            ...c.fields
              .filter((f) => !isSecret(f))
              .flatMap((f) => [
                valueText(t, f.field, f.old, models),
                valueText(t, f.field, f.new, models),
              ]),
          ]
            .join('\n')
            .toLowerCase(),
        },
      })),
      report.updated,
    ),
    section('created', report.created_rows.map(named), report.created),
    section('removed', report.removed_rows.map(named), report.removed),
    section(
      'localOnly',
      Object.entries(report.local_only).flatMap(([entity, labels]) =>
        labels.map((label) => named({ entity, label })),
      ),
    ),
  ]
  return sections.filter((s) => s.total > 0)
}

/** Every word has to be found, in any order. */
export function searchSections(sections: ReportSection[], query: string): ReportSection[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return sections
  return sections
    .map((s) => ({
      ...s,
      groups: s.groups
        .map((g) => ({
          ...g,
          rows: g.rows.filter((r) => words.every((word) => r.text.includes(word))),
        }))
        .filter((g) => g.rows.length > 0),
    }))
    .filter((s) => s.groups.length > 0)
}
