import { useMemo, useRef, useState } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { notifications } from '@mantine/notifications'
import type { BranchImportReport } from '@/api/admin'
import { useLanguage } from '@/locales/LanguageContext'
import {
  isAnswerTo,
  isApplicable,
  isPassing,
  isUnclear,
  maybeRepeated,
  problemOf,
  requestKey,
  send,
  subjectKey,
  type TransferProblem,
  type TransferRequest,
} from './transferRequest'

export type TransferPhase = 'preview' | 'apply'

/**
 * One transfer at a time on this screen, and no preview older than the last
 * import: shared by the file and by the saved states.
 */
export function useTransferGate() {
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [epoch, setEpoch] = useState(0)
  return useMemo(
    () => ({
      busy,
      epoch,
      /** False when something is already running. Synchronous, for double clicks. */
      enter() {
        if (lock.current) return false
        lock.current = true
        setBusy(true)
        return true
      },
      leave() {
        lock.current = false
        setBusy(false)
      },
      /** The configuration is, or may be, not what the previews had seen. */
      outdate: () => setEpoch((n) => n + 1),
    }),
    [busy, epoch],
  )
}
export type TransferGate = ReturnType<typeof useTransferGate>

/**
 * Names, units, histories and members show up on every screen, so everything
 * cached goes stale. Only what is on the screen is fetched again now.
 */
export const refreshAll = (qc: QueryClient) => void qc.invalidateQueries()

interface Seen {
  request: TransferRequest
  epoch: number
  report: BranchImportReport
  /** Tried and refused, or overtaken: its questions stand, it cannot be applied. */
  spent?: boolean
}

export interface Unclear {
  /** `result_unknown`: the server itself does not know. `unknown`: it did not say. */
  kind: TransferProblem['kind']
  /** Where a new saved state would tell. null for a new branch. */
  branchId: number | null
}

export interface Finished {
  request: TransferRequest
  report: BranchImportReport
}

export function useTransferRun(gate: TransferGate) {
  const qc = useQueryClient()
  const { t } = useLanguage()
  const [request, setRequest] = useState<TransferRequest | null>(null)
  const [seen, setSeen] = useState<Seen | null>(null)
  const [phase, setPhase] = useState<TransferPhase | null>(null)
  const [problem, setProblem] = useState<(TransferProblem & { during: TransferPhase }) | null>(null)
  /** An import without an answer. Stands until a preview shows how things are. */
  const [unclear, setUnclear] = useState<Unclear | null>(null)
  /** The server refused what its own preview had allowed. */
  const [turnedDown, setTurnedDown] = useState(false)
  const [finished, setFinished] = useState<Finished | null>(null)

  const sameSubject = !!seen && !!request && subjectKey(seen.request) === subjectKey(request)
  const sameAnswers = sameSubject && requestKey(seen.request) === requestKey(request)
  const fresh = sameAnswers && !seen.spent && seen.epoch === gate.epoch
  /** Keeps the questions and the answers on the screen, for the next preview. */
  const spend = () => setSeen((s) => s && { ...s, spent: true })

  /** Change what is asked for. Whatever was previewed no longer counts. */
  const change = (next: TransferRequest | null) => {
    setRequest(next)
    setFinished(null)
    setTurnedDown(false)
    setProblem(null)
  }

  const preview = async (next: TransferRequest | null = request) => {
    if (!next || !gate.enter()) return
    change(next)
    setPhase('preview')
    try {
      const report = await send(next)
      if (
        !isAnswerTo(next, report) ||
        report.applied ||
        (isApplicable(report) && !report.fingerprint)
      ) {
        spend()
        setProblem({ kind: 'unknown', during: 'preview' })
        return
      }
      setSeen({ request: next, epoch: gate.epoch, report })
      setUnclear(null)
    } catch (error) {
      spend()
      setProblem({ ...problemOf(error), during: 'preview' })
    } finally {
      setPhase(null)
      gate.leave()
    }
  }

  /** Sends the previewed request, not whatever the form holds by now. */
  const apply = async () => {
    const fingerprint = seen?.report.fingerprint
    if (!seen || !fresh || !fingerprint || !isApplicable(seen.report) || !gate.enter()) return
    setPhase('apply')
    setProblem(null)
    setTurnedDown(false)
    const uncertain = (kind: Unclear['kind'] = 'unknown') => {
      spend()
      setUnclear({
        kind,
        branchId: seen.report.matched_by === 'new' ? null : seen.report.branch_id,
      })
      gate.outdate()
      refreshAll(qc)
      // On another screen by now, this is the only way to learn of it.
      notifications.show({
        title: t('btUnclearTitle'),
        message: t('btUnclearShort'),
        color: 'orange',
        autoClose: false,
      })
    }
    try {
      const report = await send(seen.request, fingerprint)
      if (!isAnswerTo(seen.request, report)) {
        uncertain()
      } else if (report.applied) {
        setSeen(null)
        setFinished({ request: seen.request, report })
        gate.outdate()
        refreshAll(qc)
        notifications.show({
          title: t(seen.request.kind === 'file' ? 'btImportDone' : 'btUndoDone'),
          message: `${t('btBranch')} «${report.branch_name}»`,
          color: 'teal',
        })
      } else {
        setSeen({ ...seen, report })
        setTurnedDown(true)
      }
    } catch (error) {
      const found = problemOf(error)
      if (isUnclear(found)) uncertain(found.kind)
      else {
        if (!isPassing(found)) spend()
        if (maybeRepeated(found)) refreshAll(qc)
        // Whatever stood in the way may have changed the branch, or its saved states.
        else void qc.invalidateQueries({ queryKey: ['admin', 'branch-snapshots'] })
        setProblem({ ...found, during: 'apply' })
        // The login form takes the place of this screen.
        if (found.kind === 'session')
          notifications.show({
            title: t('btNotApplied'),
            message: t('btProblem_session'),
            color: 'red',
            autoClose: false,
          })
      }
    } finally {
      setPhase(null)
      gate.leave()
    }
  }

  return {
    request,
    /** The last preview, while it is of the same file, branch and mode. */
    report: sameSubject ? seen.report : null,
    /** And of the same answers and the same data: only then may it be applied. */
    fresh,
    sameAnswers,
    canApply: fresh && !turnedDown && isApplicable(seen.report) && !gate.busy,
    phase,
    busy: gate.busy,
    problem,
    unclear,
    turnedDown,
    finished,
    change,
    preview,
    apply,
  }
}
export type TransferRun = ReturnType<typeof useTransferRun>
