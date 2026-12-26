/**
 * Keys of the two dictionaries against each other and against the code.
 * A missing key is printed as its own name, so nothing else would notice.
 */
import { describe, expect, it } from 'vitest'
import { ru } from './ru'
import { uk } from './uk'

const dict = { ru: ru as Record<string, string>, uk: uk as Record<string, string> }
const isNew = (key: string) => /^(conn[A-Z]|m[A-Z0-9]|retry$|mobileVersion$)/.test(key)
const newKeys = [...new Set([...Object.keys(ru), ...Object.keys(uk)])].filter(isNew)

describe('strings of the phone interface', () => {
  it('exist in both languages and are not empty', () => {
    expect(newKeys.length).toBeGreaterThan(70)
    for (const key of newKeys) {
      expect(dict.ru[key], `ru.${key}`).toBeTruthy()
      expect(dict.uk[key], `uk.${key}`).toBeTruthy()
    }
  })

  it('take the same values and have the same number of plural forms', () => {
    const shape = (s: string) => ({
      values: (s.match(/\{\w+\}/g) ?? []).sort(),
      forms: s.split('|').length,
    })
    for (const key of newKeys) expect(shape(dict.uk[key]), key).toEqual(shape(dict.ru[key]))
  })

  it('cover every literal key the new code asks for', () => {
    const sources = import.meta.glob<string>(
      [
        '../features/mobile/*.{ts,tsx}',
        '../features/auth/*.tsx',
        '../features/overview/*.{ts,tsx}',
        '../domain/{gasPeriod,lineLag}.ts',
        '../app/App.tsx',
        '../components/AppShellLayout.tsx',
        '!../**/*.test.{ts,tsx}',
      ],
      { query: '?raw', import: 'default', eager: true },
    )
    const used = new Set<string>()
    for (const text of Object.values(sources)) {
      // Every quoted word inside a t(...) call, so that ternaries count too.
      for (const call of text.matchAll(/\bt\(([^()]*)\)/g))
        for (const word of call[1].matchAll(/'([A-Za-z]\w+)'/g)) used.add(word[1])
      for (const m of text.matchAll(/labelKey: '(\w+)'/g)) used.add(m[1])
      for (const m of text.matchAll(/OverviewEmptyError\('[^']*', '(\w+)'\)/g)) used.add(m[1])
    }
    // Words compared against inside a call, not keys.
    for (const word of ['dpd', 'admin', 'fetching', 'loading-only', 'granted', 'allowed', 'alarmCases'])
      used.delete(word)
    used.delete('domain-login-off')
    const missing = [...used].filter((k) => !dict.uk[k] || !dict.ru[k])
    expect(used.size).toBeGreaterThan(80)
    expect(missing).toEqual([])
  })
})
