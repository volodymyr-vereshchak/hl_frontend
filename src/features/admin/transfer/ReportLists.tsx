import { useDeferredValue, useMemo, useState } from 'react'
import {
  Badge,
  Box,
  Group,
  Paper,
  Stack,
  Table,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core'
import { IconChevronDown, IconChevronRight, IconSearch } from '@tabler/icons-react'
import type { BranchImportReport, TransferFieldChange } from '@/api/admin'
import { TablePagination } from '@/components/TablePagination'
import { fill } from '@/lib/text'
import { useLanguage } from '@/locales/LanguageContext'
import { reportSections, searchSections, type ReportGroup, type SectionId } from './reportRows'
import {
  entityName,
  fieldName,
  isSecret,
  matchedBy,
  valueText,
  type ModelNames,
} from './transferText'

/** A report this short is shown open. */
const SHORT = 30
const COLORS: Record<SectionId, string> = {
  changed: 'blue',
  created: 'teal',
  removed: 'red',
  localOnly: 'gray',
}
/** Recognised by something an administrator may want to look at twice. */
const WORTH_SAYING = new Set([
  'name',
  'content',
  'corrector',
  'history',
  'members',
  'map',
  'decision',
])

/** Row by row: what changes, is created, is removed, exists only here. */
export function ReportLists({
  report,
  models,
}: {
  report: BranchImportReport
  models: ModelNames
}) {
  const { t } = useLanguage()
  const [query, setQuery] = useState('')
  const wanted = useDeferredValue(query.trim())
  const sections = useMemo(() => reportSections(report, t, models), [report, t, models])
  const shown = useMemo(() => searchSections(sections, wanted), [sections, wanted])
  const short = sections.reduce((n, s) => n + s.total, 0) <= SHORT

  if (!sections.length) return null
  return (
    <Stack gap="sm">
      <TextInput
        size="xs"
        w={320}
        label={t('btSearch')}
        placeholder={t('btSearchHint')}
        leftSection={<IconSearch size={14} />}
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
      />
      {shown.length === 0 && (
        <Text size="sm" c="dimmed">
          {t('btNothingFound')}
        </Text>
      )}
      {shown.map((section) => {
        const title = t(`btSection_${section.id}${report.applied ? '_done' : ''}`)
        return (
          <Box key={section.id} component="section" aria-label={title}>
            <Group gap="xs" mb={6}>
              <Text size="sm" fw={600}>
                {title}
              </Text>
              <Badge size="sm" variant="light" color={COLORS[section.id]}>
                {section.total}
              </Badge>
            </Group>
            <Stack gap={6}>
              {section.groups.map((group) => (
                <RowGroup
                  // A new search starts from the first page, opened.
                  key={`${group.entity}:${wanted}`}
                  group={group}
                  section={section.id}
                  models={models}
                  searching={wanted !== ''}
                  openAtFirst={short || wanted !== ''}
                />
              ))}
            </Stack>
          </Box>
        )
      })}
    </Stack>
  )
}

function RowGroup({
  group,
  section,
  models,
  searching,
  openAtFirst,
}: {
  group: ReportGroup
  section: SectionId
  models: ModelNames
  searching: boolean
  openAtFirst: boolean
}) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(openAtFirst)
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(50)
  const rows = open ? group.rows.slice((page - 1) * size, page * size) : []
  const unnamed = searching ? 0 : group.total - group.rows.length

  return (
    <Paper withBorder radius="sm">
      <UnstyledButton
        w="100%"
        px="sm"
        py={6}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Group gap="xs" wrap="nowrap">
          {open ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
          <Text size="sm">{entityName(t, group.entity)}</Text>
          <Text size="sm" c="dimmed">
            {searching
              ? fill(t('btFoundOf'), { found: group.rows.length, total: group.total })
              : group.total}
          </Text>
        </Group>
      </UnstyledButton>
      {open && (
        <>
          {rows.length > 0 && (
            <Table fz="xs" layout="fixed" verticalSpacing={5}>
              <Table.Tbody>
                {rows.map((row, i) => (
                  <Table.Tr key={(page - 1) * size + i}>
                    <Table.Td
                      w={row.fields ? '38%' : undefined}
                      style={{ overflowWrap: 'anywhere', verticalAlign: 'top' }}
                    >
                      {row.label}
                      {row.how && WORTH_SAYING.has(row.how) && (
                        <Text size="xs" c="dimmed">
                          {matchedBy(t, row.how)}
                        </Text>
                      )}
                    </Table.Td>
                    {row.fields && (
                      <Table.Td style={{ overflowWrap: 'anywhere', verticalAlign: 'top' }}>
                        {row.fields.map((field) => (
                          <FieldChange
                            key={field.field}
                            entity={group.entity}
                            change={field}
                            models={models}
                          />
                        ))}
                      </Table.Td>
                    )}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
          {unnamed > 0 && (
            <Text size="xs" c="dimmed" px="sm" py={6}>
              {fill(t(section === 'created' ? 'btUnnamedCreated' : 'btUnnamed'), { n: unnamed })}
            </Text>
          )}
          {group.rows.length > 10 && (
            <TablePagination
              page={page}
              pageSize={size}
              total={group.rows.length}
              onPageChange={setPage}
              onPageSizeChange={setSize}
            />
          )}
        </>
      )}
    </Paper>
  )
}

function FieldChange({
  entity,
  change,
  models,
}: {
  entity: string
  change: TransferFieldChange
  models: ModelNames
}) {
  const { t } = useLanguage()
  return (
    <div>
      <Text span size="xs" c="dimmed">
        {fieldName(t, entity, change.field)}:{' '}
      </Text>
      {isSecret(change) ? (
        <Text span size="xs">
          {t('btSecretChanges')}
        </Text>
      ) : (
        <>
          <Text span size="xs" td="line-through" c="dimmed">
            {valueText(t, change.field, change.old, models)}
          </Text>
          <Text span size="xs" c="dimmed">
            {' → '}
          </Text>
          <Text span size="xs" fw={600}>
            {valueText(t, change.field, change.new, models)}
          </Text>
        </>
      )}
    </div>
  )
}
