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

/**
 * What a person sends through a desk: one of its actions with a value for each of its fields, or
 * an answer to the card that asks now, by its id: one of its choices, or the fields it asks for.
 */
export const deskSubmissionInput = z.union([
  z.strictObject({ action: deskId, values: z.record(deskId, z.unknown()).default({}) }),
  z.strictObject({ card: z.number().int().min(1), choice: z.string().trim().min(1).max(60) }),
  z.strictObject({ card: z.number().int().min(1), values: z.record(deskId, z.unknown()) }),
])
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
  return action === undefined ? null : { action, ...fieldValues(definition, action.fields) }
}

/** The values the named fields of the desk take, each required one present, nothing else. */
export function fieldValues(definition: DeskDefinition, ids: readonly string[]) {
  const fields = ids.flatMap((id) => definition.fields.filter((field) => field.id === id))
  const shape = Object.fromEntries(
    fields.map((field) => [field.id, field.required ? valueSchema(field) : valueSchema(field).optional()]),
  )
  return { fields, schema: z.strictObject(shape) }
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

/** A desk that is on, as the Desks list shows it. */
export interface DeskListing {
  task_id: string
  title: string
  color: string | null
  intro: string
}

/** One card on the desk: what the agent showed, which submission it answers, and when. */
export interface DeskThreadCard {
  id: number
  card: unknown
  submission_id: number | null
  /** It asked, and someone answered it; it takes no other answer. */
  answered: boolean
  created_at: string
  updated_at: string
}

/** One submission on the desk: who sent it, what, and how it ended so far. */
export interface DeskThreadSubmission {
  id: number
  person: string
  /** The action's label, or the card it answers. */
  action: string
  /** Each field's label and the value as text. */
  values: { label: string; value: string }[]
  state: 'waiting' | 'running' | 'answered' | 'unanswered'
  created_at: string
}

/** A desk as people use it: the form, and the conversation everyone who uses it sees. */
export interface DeskThread {
  task_id: string
  title: string
  color: string | null
  intro: string
  actions: DeskDefinition['actions']
  fields: DeskDefinition['fields']
  cards: DeskThreadCard[]
  submissions: DeskThreadSubmission[]
  /** A submission's turn runs now. */
  working: boolean
}
