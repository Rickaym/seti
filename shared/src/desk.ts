import { z } from 'zod'
import { CONTROL_CHARS, withoutHidden } from './plain-line.js'
import { isPlainName, PLAIN_NAME_REFUSAL } from './plain-name.js'

/** What a desk's field asks for: one of a few options, text short or long, a number or a date. */
export const DESK_FIELD_KINDS = ['choice', 'short_text', 'long_text', 'number', 'date'] as const
export type DeskFieldKind = (typeof DESK_FIELD_KINDS)[number]

/** The icons an action may take; the UI draws each with its own lucide icon. */
export const DESK_ICONS = ['question', 'rocket', 'checklist', 'calendar', 'info', 'person', 'mail', 'star'] as const
export type DeskIcon = (typeof DESK_ICONS)[number]

export const DESK_LIMITS = {
  actions: 8,
  fields: 16,
  fieldsPerAction: 4,
  options: 12,
  label: 60,
  hint: 120,
  intro: 200,
  brief: 4000,
  shortText: 200,
  longText: 2000,
} as const

const ID = /^[a-z][a-z0-9_]{0,31}$/
export const deskId = z
  .string()
  .regex(ID, 'Ids are lowercase letters, digits and _, starting with a letter, 32 at most')

/** One line a person reads: trimmed, with nothing hidden in it. */
export const deskLine = (max: number) => z.string().trim().min(1).max(max).refine(isPlainName, PLAIN_NAME_REFUSAL)

/** Text of several lines with nothing hidden in it; it may be empty. */
export const deskText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(
      (text) => !withoutHidden(text).hid && text.search(CONTROL_CHARS) === -1,
      'Text cannot hold control, invisible or direction characters',
    )

/** The longest a text field may be set to take, by kind. */
const TEXT_MAX: Partial<Record<DeskFieldKind, number>> = {
  short_text: DESK_LIMITS.shortText,
  long_text: DESK_LIMITS.longText,
}

const unique = (values: readonly string[]) => new Set(values).size === values.length

export const deskField = z
  .strictObject({
    id: deskId,
    label: deskLine(DESK_LIMITS.label),
    kind: z.enum(DESK_FIELD_KINDS),
    required: z.boolean().default(true),
    /** A choice's options, in the order people see them. */
    options: z.array(deskLine(DESK_LIMITS.label)).max(DESK_LIMITS.options).optional(),
    /** A choice that takes several options. */
    multiple: z.boolean().optional(),
    /** The longest text a short or long text field takes. */
    max_length: z.number().int().min(1).max(DESK_LIMITS.longText).optional(),
  })
  .superRefine((field, ctx) => {
    const choice = field.kind === 'choice'
    const options = field.options ?? []
    if (choice && (options.length < 2 || !unique(options))) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'A choice takes 2 or more different options' })
    }
    if (!choice && (field.options !== undefined || field.multiple !== undefined)) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'Only a choice takes options' })
    }
    const textMax = TEXT_MAX[field.kind]
    if (field.max_length !== undefined && (textMax === undefined || field.max_length > textMax)) {
      ctx.addIssue({
        code: 'custom',
        path: ['max_length'],
        message: `Only text fields take a length, short text up to ${String(DESK_LIMITS.shortText)}`,
      })
    }
  })
export type DeskField = z.infer<typeof deskField>

export const deskAction = z.strictObject({
  id: deskId,
  label: deskLine(40),
  icon: z.enum(DESK_ICONS),
  hint: deskText(DESK_LIMITS.hint).default(''),
  /** The fields the action asks for, by id; none sends it on one tap. */
  fields: z.array(deskId).max(DESK_LIMITS.fieldsPerAction).refine(unique, 'An action names a field once').default([]),
})
export type DeskAction = z.infer<typeof deskAction>

/** What people can send an agent through its desk, and the owner's brief for the agent. */
export const deskDefinition = z
  .strictObject({
    intro: deskText(DESK_LIMITS.intro).default(''),
    brief: deskText(DESK_LIMITS.brief).default(''),
    fields: z.array(deskField).max(DESK_LIMITS.fields),
    actions: z.array(deskAction).min(1).max(DESK_LIMITS.actions),
  })
  .superRefine((desk, ctx) => {
    if (!unique(desk.fields.map((field) => field.id))) {
      ctx.addIssue({ code: 'custom', path: ['fields'], message: 'Each field needs its own id' })
    }
    if (!unique(desk.actions.map((action) => action.id))) {
      ctx.addIssue({ code: 'custom', path: ['actions'], message: 'Each action needs its own id' })
    }
    const known = new Set(desk.fields.map((field) => field.id))
    for (const [index, action] of desk.actions.entries()) {
      const missing = action.fields.find((id) => !known.has(id))
      if (missing !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['actions', index, 'fields'], message: `No field ${missing}` })
      }
    }
  })
export type DeskDefinition = z.infer<typeof deskDefinition>
export type DeskDefinitionInput = z.input<typeof deskDefinition>

/** A save names the revision it edits, null for a new desk, so two editors never overwrite. */
export const deskInput = z.strictObject({
  definition: deskDefinition,
  revision: z.number().int().min(1).nullable(),
})
export type DeskInput = z.input<typeof deskInput>

/** Who saved a desk's revision: the user, the EA, or an agent at Seti control Full by its id. */
export type DeskAuthor = { by: 'user' } | { by: 'ea' } | { by: 'agent'; agent_id: string; title: string | null }

/** An agent's desk as stored. */
export interface Desk {
  definition: DeskDefinition
  revision: number
  updated_at: string
  updated_by: DeskAuthor
}

/** A stored desk this version of Seti no longer reads, which a new save replaces. */
export interface UnreadableDesk {
  revision: number
  reason: string
}

/**
 * The agent's desk; null while it has none, or while `unreadable` says why it cannot be read.
 * `enabled` is whether it is on, which only the user turns on.
 */
export interface AgentDesk {
  desk: Desk | null
  unreadable: UnreadableDesk | null
  enabled: boolean
}

/** Turns a desk on, which only the user does, or off. */
export const deskEnabledInput = z.strictObject({ enabled: z.boolean() })
export type DeskEnabledInput = z.infer<typeof deskEnabledInput>
