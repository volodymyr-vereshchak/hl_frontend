/**
 * What a line is called where its calculator is not on the screen:
 * "ГРС 1 Побут ВГ · Побут 1". The same rules as the notification of the Android
 * app has (LineNames.kt), except that nothing is shortened here.
 */
export interface LineName {
  calc: string
  line: string
}

/** EIC code of a metering point, `99ZTEST00000001A`, often cut off by the field's length. */
const EIC = /^[0-9]{2}Z[A-Z0-9]{5,}$/

/** The original if there is nothing but the code. */
export function withoutCode(name: string): string {
  const words = name.trim().split(/\s+/)
  const kept = words.filter((word) => !EIC.test(word))
  return (kept.length ? kept : words).join(' ')
}

const isWordChar = (char: string | undefined) => char !== undefined && /[\p{L}\p{Nd}]/u.test(char)

/** Whether `part` stands in `whole` as whole words. */
function holds(whole: string, part: string): boolean {
  const text = whole.toLowerCase()
  const sought = part.toLowerCase()
  for (let at = text.indexOf(sought); at >= 0; at = text.indexOf(sought, at + 1))
    if (!isWordChar(text[at - 1]) && !isWordChar(text[at + sought.length])) return true
  return false
}

function label(name: LineName, both: boolean): string {
  const calc = withoutCode(name.calc)
  const line = withoutCode(name.line)
  if (!calc) return line
  return !line || (!both && holds(calc, line)) ? calc : `${calc} · ${line}`
}

/** The labels of the lines of one list, by line id: no two rows may look the same. */
export function lineLabels(names: Map<number, LineName>): Map<number, string> {
  const short = [...names].map(([id, name]) => ({ id, name, text: label(name, false) }))
  const count = new Map<string, number>()
  for (const { text } of short) count.set(text, (count.get(text) ?? 0) + 1)
  return new Map(
    short.map(({ id, name, text }) => [id, count.get(text)! > 1 ? label(name, true) : text]),
  )
}

/** The same for rows as the server gives them. */
export const labelsOf = (rows: { line_id: number; line_name: string; calc_name: string }[]) =>
  lineLabels(new Map(rows.map((r) => [r.line_id, { calc: r.calc_name, line: r.line_name }])))
