import { describe, expect, it } from 'vitest'
import { uk } from '@/locales/uk'
import { describeAutoStatus } from './weatherAutoStatus'

const t = (k: string) => (uk as Record<string, string>)[k] ?? k
const when = (iso: string) => `@${iso.slice(11, 16)}`
const base = {
  status: 'error' as const,
  trigger: 'auto' as const,
  failed_attempts: 1,
  next_retry_at: '2026-12-07T13:00:00',
  next_run_at: '2026-12-08T12:00:00',
}

describe('describeAutoStatus', () => {
  it('names the failed scheduled attempt and the retry', () => {
    expect(describeAutoStatus(base, t, when).failure).toBe(
      'Спроба 1 з 3 не вдалася · наступна спроба: @13:00',
    )
  })

  it('says the attempts are used up after the third', () => {
    const r = describeAutoStatus({ ...base, failed_attempts: 3, next_retry_at: null }, t, when)
    expect(r.failure).toBe(
      'Спроба 3 з 3 не вдалася · спроби на сьогодні вичерпано, наступний запуск: @12:00',
    )
  })

  it('reports a manual failure with the pending scheduled retry', () => {
    const r = describeAutoStatus({ ...base, trigger: 'manual', failed_attempts: 2 }, t, when)
    expect(r.failure).toBe('Ручний запуск не вдався · наступна спроба за графіком: @13:00')
  })

  it('reports a manual failure with the next scheduled run when no retry is pending', () => {
    const r = describeAutoStatus({ ...base, trigger: 'manual', failed_attempts: 0, next_retry_at: null }, t, when)
    expect(r.failure).toBe('Ручний запуск не вдався · наступний запуск за графіком: @12:00')
  })

  it('labels a retry in progress', () => {
    const r = describeAutoStatus(
      { ...base, status: 'running', failed_attempts: 2, next_retry_at: null, next_run_at: null },
      t,
      when,
    )
    expect(r).toEqual({ failure: null, running: 'повторна спроба 3 з 3' })
    expect(describeAutoStatus({ ...base, status: 'running', failed_attempts: 0 }, t, when).running).toBeNull()
  })

  it('falls back to the plain retry line for an older server', () => {
    const r = describeAutoStatus(
      { status: 'error', next_retry_at: '2026-12-07T13:00:00', next_run_at: null },
      t,
      when,
    )
    expect(r.failure).toBe('наступна спроба: @13:00')
    expect(describeAutoStatus({ status: 'done', trigger: 'auto', failed_attempts: 0 }, t, when)).toEqual({
      failure: null,
      running: null,
    })
  })
})
