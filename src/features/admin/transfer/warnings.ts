/** The free texts of a report, made readable. */
import type { BranchImportReport, TransferDpdRequests } from '@/api/admin'
import { fill } from '@/lib/text'
import type { Translate } from './transferText'

/**
 * The warnings without those that `dpd_requests` says already. The server sends
 * both, and only the words tell them apart; were they to change, the text would
 * be shown twice, never lost.
 */
export const otherWarnings = ({ warnings, dpd_requests }: BranchImportReport) =>
  dpd_requests ? warnings.filter((w) => !/запитуватиме в ДПД/.test(w)) : warnings

export interface Renames {
  before: string
  pairs: [old: string, now: string][]
  after: string
  /** The server names only the first of many. */
  total: number
}

/** "Text: «a» → «b», «c» → «d». Text", by its shape. null for any other text. */
export function renamesIn(text: string): Renames | null {
  const start = text.indexOf(': «')
  const end = text.lastIndexOf('»')
  if (start < 0 || end < start) return null
  // Names have quotes of their own, so only the whole separators count.
  const pairs = text
    .slice(start + 3, end)
    .split('», «')
    .map((pair) => pair.split('» → «'))
  if (!pairs.every((pair): pair is [string, string] => pair.length === 2)) return null
  const rest = text.slice(end + 1)
  return {
    before: text.slice(0, start + 1),
    pairs,
    after: rest.replace(/^\.\s*/, '').trim(),
    total: Math.max(pairs.length, Number(/^ … \(\D*(\d+)/.exec(rest)?.[1] ?? 0)),
  }
}

const day = (iso: string) => iso.slice(0, 10).split('-').reverse().join('.')

/** One line for the metering points and one for the ДПД lines. */
export function dpdRequestLines(t: Translate, asked: TransferDpdRequests | null): string[] {
  if (!asked) return []
  const line = (what: string, all: number, empty: number, from: string, since: string | null) => {
    if (!all) return []
    const parts = [fill(t(what), { n: all })]
    if (empty)
      parts.push(
        fill(t('btDpdEmpty'), { n: empty }) +
          (since ? ` ${fill(t(from), { date: day(since) })}` : ''),
      )
    if (empty < all) parts.push(t(empty ? 'btDpdRest' : 'btDpdAll'))
    return [parts.join('; ')]
  }
  return [
    ...line('btDpdPoints', asked.correctors, asked.without_archive, 'btDpdFrom', asked.since),
    ...line(
      'btDpdLines',
      asked.lines,
      asked.lines_without_archive,
      'btDpdInstalled',
      asked.lines_since,
    ),
  ]
}
