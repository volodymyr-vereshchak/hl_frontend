import { useLocalStorage } from '@mantine/hooks'
import { useQuery } from '@tanstack/react-query'
import { editArchiveApi, sysArchiveApi } from '@/api/entities'
import { eventDateRange, type EventSpan } from '@/domain/eventRange'
import { counterRange } from '@/features/archive/useArchiveData'
import type { EventType } from './nav'

/** Rows on a page of alarms or changes. */
export const EVENT_PAGE_SIZES = [10, 50, 100]
const DEFAULT_SIZE = 50

/** The page size picked on this device, the same for both lists. */
export function useEventPageSize() {
  const [stored, setSize] = useLocalStorage<number>({
    sync: false,
    key: 'hlv-m-event-page-size',
    defaultValue: DEFAULT_SIZE,
    getInitialValueInEffect: false,
  })
  return [EVENT_PAGE_SIZES.includes(stored) ? stored : DEFAULT_SIZE, setSize] as const
}

/**
 * One page of the alarms or the changes of a span, newest first, and how many
 * there are in all. The counts of the period summary come from here as well, so
 * that the number tapped is the total of the list it opens.
 */
export function useEventPage({
  type,
  lineId,
  span,
  size,
  page,
  enabled,
}: {
  type: EventType
  lineId: number | null
  span: EventSpan | null
  size: number
  /** From 0, the newest. */
  page: number
  enabled: boolean
}) {
  const list = ['archive', 'events', type, lineId, span?.from, span?.to]
  return useQuery({
    queryKey: [...list, size, page],
    enabled: enabled && !!span && lineId != null,
    // The rows before stay until the next page is here, but never another list's.
    placeholderData: (prev, query) =>
      list.every((part, i) => query?.queryKey[i] === part) ? prev : undefined,
    queryFn: () => {
      const { from, to } = counterRange(span!.kind, eventDateRange(span!))
      return (type === 'sys' ? sysArchiveApi : editArchiveApi).getPaged([lineId!], from, to, {
        skip: page * size,
        limit: size,
        orderBy: 'period',
        orderDir: 'desc',
      })
    },
  })
}
