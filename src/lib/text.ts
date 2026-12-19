/** Small helpers for strings that come out of the locale dictionaries. */

/** Puts values into the `{name}` placeholders of a template. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? String(values[key]) : whole,
  )
}

/**
 * The right one of three "one|few|many" forms: 1 лінія, 2 лінії, 5 ліній.
 * Ukrainian and Russian share the rule.
 */
export function plural(n: number, forms: string): string {
  const [one, few, many] = forms.split('|')
  const d = Math.abs(n) % 10
  const dd = Math.abs(n) % 100
  if (d === 1 && dd !== 11) return one
  return d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? few : many
}
