import {
  deskDefinition,
  type DeskAction,
  type DeskDefinition,
  type DeskField,
  type DeskFieldKind,
  type DeskIcon,
} from '@seti/shared'
import {
  CalendarDays,
  Info,
  ListChecks,
  Mail,
  MessageCircleQuestion,
  Rocket,
  Star,
  User,
  type LucideIcon,
} from 'lucide-react'

/** The lucide icon each desk action icon draws as. */
export const DESK_ICON_GLYPHS: Readonly<Record<DeskIcon, LucideIcon>> = {
  question: MessageCircleQuestion,
  rocket: Rocket,
  checklist: ListChecks,
  calendar: CalendarDays,
  info: Info,
  person: User,
  mail: Mail,
  star: Star,
}

export const KIND_LABELS: Readonly<Record<DeskFieldKind, string>> = {
  choice: 'Choice',
  short_text: 'Short text',
  long_text: 'Long text',
  number: 'Number',
  date: 'Date',
}

/** A field as the editor holds it: a choice's options as typed, one per line. */
export interface FieldDraft extends Omit<DeskField, 'options'> {
  options: string
  /** Names the field's row while it is edited, as the id of a new field follows its label. */
  key: string
}

export interface DeskDraft {
  intro: string
  brief: string
  fields: FieldDraft[]
  actions: DeskAction[]
}

export const EMPTY_DRAFT: DeskDraft = {
  intro: '',
  brief: '',
  fields: [],
  actions: [{ id: 'ask', label: 'Ask a question', icon: 'question', hint: '', fields: [] }],
}

export const draftOf = (definition: DeskDefinition): DeskDraft => ({
  ...definition,
  fields: definition.fields.map((field) => ({
    ...field,
    options: (field.options ?? []).join('\n'),
    key: field.id,
  })),
})

/** An id from a label, as stored ids look, made unique among `taken`. */
export function idFrom(label: string, taken: readonly string[]): string {
  const slug = label
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((part) => part !== '')
    .join('_')
    .slice(0, 28)
  let stem = slug
  if (!/^[a-z]/.test(stem)) {
    stem = slug === '' ? 'f' : `f_${slug}`
  }
  let id = stem
  let n = 2
  while (taken.includes(id)) {
    id = `${stem}_${String(n)}`
    n += 1
  }
  return id
}

export const newField = (fields: readonly FieldDraft[]): FieldDraft => ({
  key: idFrom(
    'field',
    fields.map((field) => field.key),
  ),
  id: idFrom(
    'field',
    fields.map((field) => field.id),
  ),
  label: '',
  kind: 'short_text',
  required: true,
  options: '',
})

export const newAction = (taken: readonly string[]): DeskAction => ({
  id: idFrom('action', taken),
  label: '',
  icon: 'question',
  hint: '',
  fields: [],
})

function fieldOf(field: FieldDraft): DeskField {
  const base = { id: field.id, label: field.label, kind: field.kind, required: field.required }
  if (field.kind === 'choice') {
    const options = field.options
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
    return { ...base, options, ...(field.multiple === undefined ? {} : { multiple: field.multiple }) }
  }
  const text = field.kind === 'short_text' || field.kind === 'long_text'
  return text && field.max_length !== undefined ? { ...base, max_length: field.max_length } : base
}

/** The draft as the server takes it, or the first problem with it in words. */
export function definitionOf(
  draft: DeskDraft,
): { ok: true; definition: DeskDefinition } | { ok: false; error: string } {
  const parsed = deskDefinition.safeParse({ ...draft, fields: draft.fields.map(fieldOf) })
  if (parsed.success) {
    return { ok: true, definition: parsed.data }
  }
  const issue = parsed.error.issues[0]
  return {
    ok: false,
    error: issue === undefined ? 'The desk is not valid' : `${issue.path.join('.')}: ${issue.message}`,
  }
}
