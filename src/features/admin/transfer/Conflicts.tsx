import { useState } from 'react'
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Group,
  Paper,
  Radio,
  Select,
  Stack,
  Text,
} from '@mantine/core'
import { IconAlertTriangle, IconInfoCircle } from '@tabler/icons-react'
import type { BranchImportReport, TransferConflict } from '@/api/admin'
import { TablePagination } from '@/components/TablePagination'
import { fill } from '@/lib/text'
import { useLanguage } from '@/locales/LanguageContext'
import type { Decided, LumgChoice } from './transferRequest'
import { entityName, matchedBy, reasonName } from './transferText'

const CREATE = 'create'
type Decisions = Record<string, Decided>

const without = (decisions: Decisions, key: string): Decisions =>
  Object.fromEntries(Object.entries(decisions).filter(([k]) => k !== key))

/** The questions only a person can answer, each with the rows it is about. */
export function BlockingConflicts({
  conflicts,
  decisions,
  disabled,
  onChange,
}: {
  conflicts: TransferConflict[]
  decisions: Decisions
  disabled: boolean
  onChange: (decisions: Decisions) => void
}) {
  const { t } = useLanguage()
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(10)
  if (!conflicts.length) return null

  const current = Math.min(page, Math.ceil(conflicts.length / size))
  const left = conflicts.filter((c) => !decisions[c.key]).length
  const decide = (conflict: TransferConflict, value: string) => {
    const chosen = conflict.candidates.find((c) => String(c.id) === value)
    onChange({
      ...decisions,
      [conflict.key]: {
        decision: chosen ? { use: chosen.id } : { create: true },
        entity: conflict.entity,
        label: conflict.label,
        choice: chosen?.label ?? null,
      },
    })
  }

  const agree = (conflict: TransferConflict, yes: boolean) =>
    onChange(
      yes
        ? {
            ...decisions,
            [conflict.key]: {
              decision: { confirm: true },
              entity: conflict.entity,
              label: conflict.label,
              choice: null,
            },
          }
        : without(decisions, conflict.key),
    )

  return (
    <Alert
      color="orange"
      variant="light"
      icon={<IconAlertTriangle size={16} />}
      title={fill(t('btConflictsTitle'), { n: conflicts.length })}
    >
      <Text size="xs" mb="sm">
        {t('btConflictsHint')} {fill(t('btConflictsLeft'), { n: left })}
      </Text>
      <Stack gap="xs">
        {conflicts.slice((current - 1) * size, current * size).map((conflict) => {
          const made = decisions[conflict.key]?.decision
          const value = !made ? null : 'use' in made ? String(made.use) : CREATE
          const agreed = !!made && 'confirm' in made
          return (
            <Paper key={conflict.key} withBorder radius="sm" p="sm">
              <Radio.Group
                value={value}
                onChange={(v) => decide(conflict, v)}
                label={
                  <Group gap="xs" component="span">
                    <span>{conflict.label}</span>
                    <Badge size="xs" variant="light" color="gray" component="span">
                      {entityName(t, conflict.entity)}
                    </Badge>
                    <Badge size="xs" variant="light" color="orange" component="span">
                      {reasonName(t, conflict.reason)}
                    </Badge>
                  </Group>
                }
                description={conflict.message}
              >
                <Stack gap={6} mt="xs">
                  {conflict.candidates.map((c) => (
                    <Radio
                      key={c.id}
                      size="xs"
                      value={String(c.id)}
                      disabled={disabled}
                      label={c.label}
                      description={[
                        conflict.entity !== 'grmu_branch' && matchedBy(t, c.matched_by),
                        c.details,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    />
                  ))}
                  {conflict.can_create && (
                    <Radio
                      size="xs"
                      value={CREATE}
                      disabled={disabled}
                      label={t(
                        conflict.entity === 'grmu_branch' ? 'btCreateBranch' : 'btCreateNew',
                      )}
                    />
                  )}
                  {conflict.can_confirm && (
                    <>
                      {conflict.reason === 'archive_hidden' && (
                        <Text size="sm">{t('btArchiveHidden')}</Text>
                      )}
                      <Checkbox
                        size="xs"
                        checked={agreed}
                        disabled={disabled}
                        label={t(
                          conflict.reason === 'archive_hidden' ? 'btAgreeHidden' : 'btAgree',
                        )}
                        onChange={(e) => agree(conflict, e.currentTarget.checked)}
                      />
                    </>
                  )}
                  {!conflict.can_create &&
                    !conflict.can_confirm &&
                    conflict.candidates.length === 0 && <Text size="xs">{t('btNoWayOut')}</Text>}
                </Stack>
              </Radio.Group>
            </Paper>
          )
        })}
      </Stack>
      {conflicts.length > 10 && (
        <TablePagination
          page={current}
          pageSize={size}
          total={conflicts.length}
          onPageChange={setPage}
          onPageSizeChange={setSize}
        />
      )}
    </Alert>
  )
}

/** Nothing to answer here: what the server settled by itself. */
export function ConflictNotes({ conflicts }: { conflicts: TransferConflict[] }) {
  const { t } = useLanguage()
  if (!conflicts.length) return null
  return (
    <Alert color="gray" variant="light" icon={<IconInfoCircle size={16} />} title={t('btNotes')}>
      <Stack gap={4} mah={320} style={{ overflowY: 'auto' }}>
        {conflicts.map((c, i) => (
          <Text key={i} size="xs" style={{ overflowWrap: 'anywhere' }}>
            <b>
              {entityName(t, c.entity)} — {reasonName(t, c.reason)}
            </b>
            : {c.label}. {c.message}
          </Text>
        ))}
      </Stack>
    </Alert>
  )
}

/** Decisions whose conflicts are gone from the report, so that they can be taken back. */
export function MadeDecisions({
  decisions,
  open,
  disabled,
  onChange,
}: {
  decisions: Decisions
  /** Keys still shown as conflicts: those are answered in their own place. */
  open: ReadonlySet<string>
  disabled: boolean
  onChange: (decisions: Decisions) => void
}) {
  const { t } = useLanguage()
  const made = Object.entries(decisions).filter(([key]) => !open.has(key))
  if (!made.length) return null
  return (
    <Alert color="gray" variant="light" title={t('btDecisions')}>
      <Stack gap={4} mah={220} style={{ overflowY: 'auto' }}>
        {made.map(([key, d]) => (
          <Group key={key} gap="xs" wrap="nowrap" justify="space-between">
            <Text size="xs" style={{ overflowWrap: 'anywhere' }}>
              {entityName(t, d.entity)}: {d.label} →{' '}
              <b>{d.choice ?? t('confirm' in d.decision ? 'btAgreed' : 'btCreateNew')}</b>
            </Text>
            <Button
              size="compact-xs"
              variant="subtle"
              style={{ flexShrink: 0 }}
              disabled={disabled}
              aria-label={fill(t('btTakeBackNamed'), { name: d.label })}
              onClick={() => onChange(without(decisions, key))}
            >
              {t('btTakeBack')}
            </Button>
          </Group>
        ))}
      </Stack>
    </Alert>
  )
}

/**
 * A ЛУМГ renamed at the branch matches nothing here, so it would arrive as a
 * second one with a copy of every обчислювач and line under it, while the
 * originals keep the archive.
 */
export function LumgMapping({
  report,
  value,
  decided,
  disabled,
  onChange,
}: {
  report: BranchImportReport
  value: Record<string, LumgChoice>
  /** ЛУМГ answered as conflicts. */
  decided: ReadonlySet<string>
  disabled: boolean
  onChange: (map: Record<string, LumgChoice>) => void
}) {
  const { t } = useLanguage()
  // A mapped one is in neither list of the report any more.
  const names = [...new Set([...report.new_lumgs, ...Object.keys(value)])].filter(
    (name) => !decided.has(name),
  )
  const here = [
    ...new Map([...report.unmatched_lumgs, ...Object.values(value)].map((l) => [l.id, l])).values(),
  ].sort((a, b) => a.name.localeCompare(b.name, 'uk'))
  if (!names.length || !here.length) return null

  const choose = (name: string, picked: string | null) => {
    const rest = Object.fromEntries(Object.entries(value).filter(([k]) => k !== name))
    const lumg = here.find((l) => String(l.id) === picked)
    onChange(lumg ? { ...rest, [name]: { id: lumg.id, name: lumg.name } } : rest)
  }

  return (
    <Alert
      color="yellow"
      variant="light"
      icon={<IconAlertTriangle size={16} />}
      title={t('btLumgTitle')}
    >
      <Text size="xs" mb={8}>
        {t('btLumgHint')}
      </Text>
      <Stack gap={6}>
        {names.map((name) => {
          const taken = new Set(
            Object.entries(value)
              .filter(([other]) => other !== name)
              .map(([, l]) => l.id),
          )
          return (
            <Group key={name} gap="sm" wrap="nowrap">
              <Text size="xs" w={240} style={{ overflowWrap: 'anywhere' }}>
                {name}
              </Text>
              <Select
                size="xs"
                w={280}
                aria-label={name}
                data={[
                  { value: CREATE, label: t('btCreateNew') },
                  ...here
                    .filter((l) => !taken.has(l.id))
                    .map((l) => ({ value: String(l.id), label: l.name })),
                ]}
                value={value[name] ? String(value[name].id) : CREATE}
                onChange={(v) => choose(name, v)}
                disabled={disabled}
                allowDeselect={false}
              />
            </Group>
          )
        })}
      </Stack>
    </Alert>
  )
}
