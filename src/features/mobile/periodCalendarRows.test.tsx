/**
 * The period sheet's calendar has six week rows in every month: the sheet sits
 * on the bottom edge, so a shorter month would move the month arrows under a
 * thumb tapping through months.
 */
import { render } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { beforeAll, describe, expect, it } from 'vitest'
import { LanguageProvider } from '@/locales/LanguageContext'
import { browserStubs } from '@/test/fakeBackend'
import { PeriodPanel } from './PeriodSheet'

beforeAll(browserStubs)

const rowsFor = (day: string) => {
  const { container, unmount } = render(
    <MantineProvider>
      <LanguageProvider>
        <PeriodPanel
          kind="daily"
          period={{ from: day, to: day }}
          today="2027-03-31"
          onApply={() => {}}
        />
      </LanguageProvider>
    </MantineProvider>,
  )
  const rows = container.querySelectorAll('table tbody tr').length
  const hidden = container.querySelectorAll('[data-hidden]').length
  unmount()
  return { rows, hidden }
}

describe('the period calendar', () => {
  it.each([
    ['February 2027, four weeks from a Monday', '2027-02-10', 14],
    ['December 2026, five weeks', '2026-12-10', 11],
    ['November 2026, six weeks', '2026-11-10', 12],
  ])('has six rows in %s', (_name, day, hidden) => {
    // Days of the neighbouring months are drawn but hidden: they hold the rows.
    expect(rowsFor(day)).toEqual({ rows: 6, hidden })
  })
})
