/**
 * What an import is asked to do, and what its answer allows. Pure: the rules
 * that decide whether «Застосувати» may be pressed live here, apart from the
 * screen.
 */
import {
  branchTransferApi,
  type BranchImportReport,
  type BranchSnapshot,
  type TransferDecision,
  type TransferMode,
} from '@/api/admin'
import { ApiError } from '@/lib/apiClient'

/** The chosen file, read into memory: what is applied is what was previewed,
 *  whatever happens to the file on the disk in between. */
export interface PickedFile {
  /** Distinguishes two picks of a file with the same name. */
  pick: number
  name: string
  content: Blob
}

/** `auto` leaves it to the file, `new` always creates a branch. */
export type TransferTarget = 'auto' | 'new' | number

/** A decision with what the screen has to say about it once the conflict is gone. */
export interface Decided {
  decision: TransferDecision
  entity: string
  label: string
  /** The candidate picked; null = a new row, or an agreement. */
  choice: string | null
}

export interface LumgChoice {
  id: number
  name: string
}

interface RequestBase {
  decisions: Record<string, Decided>
}

export interface FileRequest extends RequestBase {
  kind: 'file'
  file: PickedFile
  mode: TransferMode
  target: TransferTarget
  /** ЛУМГ of the file → the one here that it renames. */
  lumgMap: Record<string, LumgChoice>
}

export interface SnapshotRequest extends RequestBase {
  kind: 'snapshot'
  branchId: number
  snapshotId: number
  /** Absent when undo is pressed right after an import. */
  info?: BranchSnapshot
}

export type TransferRequest = FileRequest | SnapshotRequest

const sorted = <T>(record: Record<string, T>) =>
  Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1))

/** The file, branch, mode: without the answers to the questions of the report. */
export function subjectKey(request: TransferRequest): string {
  return request.kind === 'file'
    ? JSON.stringify(['file', request.file.pick, request.mode, request.target])
    : JSON.stringify(['snapshot', request.branchId, request.snapshotId])
}

/** Equal keys send equal requests. */
export function requestKey(request: TransferRequest): string {
  return JSON.stringify([
    subjectKey(request),
    sorted(request.decisions).map(([key, d]) => [key, d.decision]),
    request.kind === 'file' ? sorted(request.lumgMap).map(([name, l]) => [name, l.id]) : [],
  ])
}

/** A preview, or, with the fingerprint of one, the import itself. */
export function send(request: TransferRequest, fingerprint?: string): Promise<BranchImportReport> {
  const dryRun = fingerprint === undefined
  const decisions = Object.fromEntries(
    Object.entries(request.decisions).map(([key, d]) => [key, d.decision]),
  )
  if (request.kind === 'snapshot')
    return branchTransferApi.applySnapshot(
      request.branchId,
      request.snapshotId,
      dryRun,
      decisions,
      fingerprint,
    )
  return branchTransferApi.upload(request.file.content, request.file.name, {
    dryRun,
    mode: request.mode,
    targetBranchId: typeof request.target === 'number' ? request.target : undefined,
    createNew: request.target === 'new',
    lumgMap: Object.fromEntries(Object.entries(request.lumgMap).map(([k, v]) => [k, v.id])),
    decisions,
    fingerprint,
  })
}

/**
 * Whether this is the answer to that request. A server from before the modes
 * would ignore `mode` and the decisions without a word.
 */
export function isAnswerTo(
  request: TransferRequest,
  report: unknown,
): report is BranchImportReport {
  if (!report || typeof report !== 'object') return false
  const r = report as Partial<BranchImportReport>
  return (
    typeof r.applied === 'boolean' &&
    Array.isArray(r.errors) &&
    Array.isArray(r.conflicts) &&
    Array.isArray(r.changes) &&
    r.mode === (request.kind === 'file' ? request.mode : 'undo')
  )
}

export const blockingConflicts = (report: BranchImportReport) =>
  report.conflicts.filter((c) => c.blocking)

/** `errors` alone is not the gate: an open conflict refuses the import with none. */
export const isApplicable = (report: BranchImportReport) =>
  report.errors.length === 0 && blockingConflicts(report).length === 0

const sum = (counts: Record<string, number>) =>
  Object.values(counts).reduce((total, n) => total + n, 0)

export const totals = (report: BranchImportReport) => ({
  created: sum(report.created),
  updated: sum(report.updated),
  removed: sum(report.removed),
  localOnly: Object.values(report.local_only).reduce((n, rows) => n + rows.length, 0),
})

/** Refusals the server names itself. Each has a text of its own. */
const CODES = {
  409: ['import_running', 'db_busy', 'preview_outdated'],
  503: ['connection_lost', 'result_unknown'],
} as const
type Code = (typeof CODES)[keyof typeof CODES][number]

export type TransferProblem =
  | { kind: 'session' | 'forbidden' | 'tooLarge' | 'gone' }
  /** The server said no and why; nothing was changed. */
  | { kind: 'refused'; message: string }
  /** The same with a name; `result_unknown` is the one that does not say no. */
  | { kind: Code }
  /** No answer, or one that leaves open what happened. */
  | { kind: 'unknown' }

/** Nothing was changed and the preview still holds: the same may be sent again. */
export const isPassing = ({ kind }: TransferProblem) =>
  kind === 'import_running' || kind === 'db_busy' || kind === 'connection_lost'

/**
 * A browser repeats a POST by itself when the connection breaks before an
 * answer. These may be the answer to such a repeat, with the first one written
 * or still at work, so they must not be told as "nothing was changed".
 */
export const maybeRepeated = ({ kind }: TransferProblem) =>
  kind === 'preview_outdated' || kind === 'import_running'

export const isUnclear = ({ kind }: TransferProblem) =>
  kind === 'unknown' || kind === 'result_unknown'

export function problemOf(error: unknown): TransferProblem {
  if (!(error instanceof ApiError)) return { kind: 'unknown' }
  switch (error.status) {
    case 401:
      return { kind: 'session' }
    case 403:
      return { kind: 'forbidden' }
    case 404:
      return { kind: 'gone' }
    case 413:
      return { kind: 'tooLarge' }
    case 400:
    case 422:
      return { kind: 'refused', message: error.message }
    case 409:
    case 503: {
      // Without a code it is not the transfer that answered.
      const code = (CODES[error.status] as readonly Code[]).find((c) => c === error.code)
      return { kind: code ?? 'unknown' }
    }
    default:
      return { kind: 'unknown' }
  }
}
