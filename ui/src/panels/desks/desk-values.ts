import type { DeskField } from '@seti/shared'

/** The longest text a text field takes when the desk sets no length, by kind. */
export const TEXT_MAX = { short_text: 200, long_text: 2000 } as const

/** What a person typed or picked so far, by field id; a choice of several is an array. */
export type DeskValues = Record<string, string | string[]>

/** The values as the desk takes them: numbers as numbers, empty optional fields left out. */
export function submittedValues(fields: readonly DeskField[], values: DeskValues): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const field of fields) {
    const value = values[field.id]
    if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) {
      continue
    }
    out[field.id] = field.kind === 'number' && typeof value === 'string' ? Number(value) : value
  }
  return out
}

/** Whether every required field has a value. */
export const ready = (fields: readonly DeskField[], values: DeskValues) =>
  fields.every((field) => {
    const value = values[field.id]
    return !field.required || (value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0))
  })

/** A choice's picks as a list, whether it takes one or several. */
export function pickedOf(value: string | string[] | undefined): string[] {
  if (Array.isArray(value)) {
    return value
  }
  return value === undefined || value === '' ? [] : [value]
}
