/** The cases of LineNamesTest.kt of the Android app: both must call a line the same. */
import { describe, expect, it } from 'vitest'
import { lineLabels, withoutCode } from './lineNames'

const labels = (...names: [calc: string, line: string][]) => [
  ...lineLabels(new Map(names.map(([calc, line], i) => [i, { calc, line }]))).values(),
]

describe('the name of a line', () => {
  it.each([
    ['ГРС 1 Побут ВГ 99ZTEST00000001A', 'Побут 1', 'ГРС 1 Побут ВГ · Побут 1'],
    ['ГРС 1 Вигадань Приклад', 'Нитка Виг.Завод 99ZTEST00000002B', 'ГРС 1 Вигадань Приклад · Нитка Виг.Завод'],
    ['ГРС Вигадана 99ZTEST00000003C', 'Вигадана', 'ГРС Вигадана'],
    ['ГРС-3 Вигадань 99ZTEST00000004D', 'ГРС 3', 'ГРС-3 Вигадань · ГРС 3'],
    ['ГРС Новоприкладна ВГ 99ZTEST000', 'Н-прикладная 99ZTEST00000005E', 'ГРС Новоприкладна ВГ · Н-прикладная'],
    ['Прикладзавод ВГ', 'ВП ЗРАЗОК', 'Прикладзавод ВГ · ВП ЗРАЗОК'],
    // Whole words only.
    ['ГРС ВИГАДАНА', 'Вигадана', 'ГРС ВИГАДАНА'],
    ['ГРС Вигадана-2', 'вигадана', 'ГРС Вигадана-2'],
    ['ГРС Вигадана', 'Вигадка', 'ГРС Вигадана · Вигадка'],
    ['ГРС Вигадана', 'Вига', 'ГРС Вигадана · Вига'],
    ['ГРС 12', '1', 'ГРС 12 · 1'],
    ['ГРС 12 нитка 1', '1', 'ГРС 12 нитка 1'],
    ['Вигадана', 'ГРС Вигадана', 'Вигадана · ГРС Вигадана'],
    // One part missing.
    ['', 'Нитка', 'Нитка'],
    ['ГРС', ' ', 'ГРС'],
  ])('%s, %s', (calc, line, label) => expect(labels([calc, line])).toEqual([label]))

  it.each([
    ['ГРС 99ZTEST0', 'ГРС'],
    [' ГРС  99ZTEST00000001A Схід ', 'ГРС Схід'],
    ...[
      'ГРС 99ZTEST',
      'ГРС 99ztest00000001a',
      'ГРС99ZTEST00000001A',
      'ГРС 9ZTEST00000001',
      'ГРС 12345678',
      '99ZTEST00000001A',
    ].map((same) => [same, same]),
  ])('%s without the code', (name, rest) => expect(withoutCode(name)).toBe(rest))

  it('has both parts where two rows would look the same', () => {
    expect(
      labels(['ГРС Схід Побут 1', 'Побут'], ['ГРС Схід Побут 1', '1'], ['ГРС Захід', 'Захід']),
    ).toEqual(['ГРС Схід Побут 1 · Побут', 'ГРС Схід Побут 1 · 1', 'ГРС Захід'])
    expect(labels(['ГРС Схід', 'Схід'], ['ГРС Схід', 'Нитка 2'])).toEqual([
      'ГРС Схід',
      'ГРС Схід · Нитка 2',
    ])
  })

  it('is never shortened', () => {
    const calc = 'ГРС '.repeat(20).trim()
    expect(labels([calc, 'Нитка основна'])).toEqual([`${calc} · Нитка основна`])
  })
})
