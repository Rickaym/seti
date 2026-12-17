import { z } from 'zod'
import { deskId, deskText, type DeskDefinition, type DeskField } from './desk.js'
import { isPlainName } from './plain-name.js'

export const DESK_SUBMISSION_LIMITS = {
  /** The whole submission as JSON. */
  bytes: 4096,
  /** Submissions one desk holds waiting; one more is refused as busy. */
  waiting: 10,
  /** Submissions one person sends one desk in an hour. */
  personHour: 20,
  /** Submissions one desk takes in an hour, and in a day, from everyone together. */
  deskHour: 60,
  deskDay: 200,
  /** A submission that waited this long ends unanswered rather than run under a changed desk. */
  waitMs: 24 * 3_600_000,
  /** Sends to desks one client makes in a minute, refused ones included. */
  clientMinute: 30,
} as const

/** What a person sends through a desk: one of its actions, with a value for each of its fields. */
export const deskSubmissionInput = z.strictObject({
  action: deskId,
  values: z.record(deskId, z.unknown()).default({}),
})
export type DeskSubmissionInput = z.input<typeof deskSubmissionInput>

/** A value a field takes, by its kind; text is trimmed and holds nothing hidden. */
function valueSchema(field: DeskField): z.ZodType {
  switch (field.kind) {
    case 'choice': {
      const one = z.enum((field.options ?? []) as [string, ...string[]])
      return field.multiple === true
        ? z
            .array(one)
            .min(1)
            .refine((picked) => new Set(picked).size === picked.length, 'Pick each option once')
        : one
    }
    case 'short_text':
    case 'long_text': {
      const text = deskText(field.max_length ?? (field.kind === 'short_text' ? 200 : 2000))
      return text.pipe(z.string().min(1))
    }
    case 'number':
      return z.number()
    case 'date':
      return z.iso.date()
  }
}

/**
 * The values an action of the stored desk takes: each of its fields, required ones present, and
 * nothing else; null when the desk has no such action.
 */
export function submissionValues(definition: DeskDefinition, actionId: string) {
  const action = definition.actions.find((entry) => entry.id === actionId)
  if (action === undefined) {
    return null
  }
  const fields = action.fields.flatMap((id) => definition.fields.filter((field) => field.id === id))
  const shape = Object.fromEntries(
    fields.map((field) => [field.id, field.required ? valueSchema(field) : valueSchema(field).optional()]),
  )
  return { action, fields, schema: z.strictObject(shape) }
}

/** A submission Seti took: its id, and how many wait before it. */
export interface DeskSubmissionAccepted {
  id: number
  ahead: number
}

/** The longest name a desk records for who sent a submission. */
const PERSON_CHARS = 120

/** An identity from the identity proxy as a desk names it: one plain line, 120 characters at most. */
export function deskPersonName(identity: string | null): string {
  const name = (identity ?? '').trim().slice(0, PERSON_CHARS)
  return name !== '' && isPlainName(name) ? name : 'an identity Seti cannot show'
}
