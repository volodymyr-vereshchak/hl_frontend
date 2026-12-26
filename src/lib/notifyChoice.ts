/**
 * The user's choice of lines and alarms: one queue of saves per QueryClient,
 * shared by every screen. A change is a function of the choice as it is known
 * when it is sent, not a finished answer: a change made on another phone, or
 * one still on its way, is built upon and not undone.
 */
import { notifyManager, onlineManager, type QueryClient } from '@tanstack/react-query'
import { notifyApi, type NotifySettings, type NotifySettingsIn } from '@/api/notify'
import { ApiError } from './apiClient'
import { TOPOLOGY_KEYS } from './topologyKeys'

export const SETTINGS_KEY = ['notify', 'settings']
// Under 'archive', so that a new hour in the database refreshes them as well.
export const ALARMS_KEY = ['archive', 'alarms']

export type ChoiceChange = (now: NotifySettings) => NotifySettingsIn

interface Snapshot {
  /** Not saved yet, in the order made. */
  pending: ChoiceChange[]
  /** Why the last save failed, until somebody has seen it. */
  error: unknown
  /** Grows whenever answers about "my" lines stop being true. */
  epoch: number
}

/** Older settings are asked for anew before a change is built on them. */
const FRESH_MS = 30_000

/** What has to be sent for the changes, all in one. */
const bodyOf = (settings: NotifySettings, changes: ChoiceChange[]): NotifySettingsIn =>
  changes.reduce<NotifySettingsIn>(
    (body, change) => ({ ...body, ...change({ ...settings, ...body }) }),
    {},
  )
export const withChanges = (settings: NotifySettings, changes: ChoiceChange[]): NotifySettings =>
  changes.length ? { ...settings, ...bodyOf(settings, changes) } : settings

const choiceOf = ({ alarm_ids, scope }: NotifySettings) => {
  const ids = [alarm_ids, scope.branch_ids, scope.lumg_ids, scope.line_ids]
  return JSON.stringify(ids.map((list) => [...list].sort((a, b) => a - b)))
}

function createQueue(qc: QueryClient) {
  let sending: ChoiceChange[] = []
  let waiting: ChoiceChange[] = []
  let error: unknown = null
  let epoch = 0
  /** Another user: answers to the one before are nobody's. */
  let owner = 0
  /** Counts the beginnings and the ends of saves. */
  let saves = 0
  let putting: Promise<void> | null = null
  let abort = new AbortController()
  let running: Promise<boolean> | null = null
  let watchers = 0
  const listeners = new Set<() => void>()
  let snapshot: Snapshot = { pending: [], error: null, epoch: 0 }

  const emit = () => {
    snapshot = { pending: [...sending, ...waiting], error, epoch }
    listeners.forEach((listener) => listener())
  }

  /** Of another choice, the answers about "my" lines are not even to be shown. */
  const forgetMine = () => {
    epoch++
    void qc.resetQueries({
      queryKey: ALARMS_KEY,
      predicate: (query) => query.queryKey.includes('mine'),
    })
  }

  /** The settings, never as they were before a save that has ended meanwhile. */
  const load = async (): Promise<NotifySettings> => {
    const asker = owner
    for (;;) {
      const before = saves
      const answer = await notifyApi.getSettings()
      if (asker !== owner) throw new Error('The user has changed')
      if (before === saves && !putting) {
        const known = qc.getQueryData<NotifySettings>(SETTINGS_KEY)
        // Chosen anew on another device.
        if (known && choiceOf(known) !== choiceOf(answer))
          notifyManager.batch(() => {
            forgetMine()
            emit()
          })
        return answer
      }
      await putting
    }
  }

  const drain = async (): Promise<boolean> => {
    const sender = owner
    try {
      while (waiting.length) {
        // Without a network the query below would wait for one, and the screen with it.
        if (!onlineManager.isOnline()) throw new ApiError('No network')
        const settings = await qc.fetchQuery({
          queryKey: SETTINGS_KEY,
          queryFn: load,
          staleTime: FRESH_MS,
        })
        if (sender !== owner) return false
        sending = waiting
        waiting = []
        saves++
        const put = notifyApi.saveSettings(bodyOf(settings, sending), abort.signal)
        putting = put.then(
          () => {},
          () => {},
        )
        const answer = await put
        if (sender !== owner) return false
        saves++
        putting = null
        sending = []
        notifyManager.batch(() => {
          qc.setQueryData<NotifySettings>(SETTINGS_KEY, answer)
          forgetMine()
          emit()
        })
      }
      running = null
      return true
    } catch (err) {
      if (sender !== owner) return false
      saves++
      putting = null
      running = null
      sending = []
      waiting = []
      error = err
      emit()
      // Without an answer nobody knows whether it was saved.
      void qc.refetchQueries({ queryKey: SETTINGS_KEY })
      // Refused: something of the choice is no longer there.
      if (err instanceof ApiError && err.status === 422)
        void qc.invalidateQueries({ queryKey: TOPOLOGY_KEYS.tree })
      return false
    }
  }

  return {
    load,
    read: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /** Resolves to whether everything asked for so far is saved. */
    save: (change: ChoiceChange): Promise<boolean> => {
      waiting = [...waiting, change]
      error = null
      emit()
      // Requests go one at a time, the later changes together in the next one.
      return (running ??= drain())
    },
    /** For a screen that shows the error: once left, it has been seen. */
    watch: () => {
      watchers++
      return () => {
        watchers--
        const told = error
        // Not at once: the next screen may show it as well.
        queueMicrotask(() => {
          if (watchers || told == null || told !== error) return
          error = null
          emit()
        })
      }
    },
    reset: () => {
      owner++
      saves++
      abort.abort()
      abort = new AbortController()
      putting = null
      running = null
      sending = []
      waiting = []
      error = null
      epoch++
      emit()
    },
  }
}

const queues = new WeakMap<QueryClient, ReturnType<typeof createQueue>>()

export function choiceQueue(qc: QueryClient) {
  let queue = queues.get(qc)
  if (!queue) queues.set(qc, (queue = createQueue(qc)))
  return queue
}
