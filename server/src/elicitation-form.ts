import {
  QUESTION_HEADER_MAX,
  QUESTION_LABEL_MAX,
  QUESTION_OPTIONS_MAX,
  QUESTION_PROMPT_MAX,
  type ElicitValue,
  type McpElicitationAsk,
  type Question,
} from '@seti/shared'
import type { ServerQuestion } from './questions.js'
import { redactSecrets } from './scrub.js'

/** One field an MCP server asks the user to fill, as Seti can show it. */
interface Field {
  key: string
  label: string
  type: 'boolean' | 'text' | 'number' | 'integer' | 'choice' | 'multi'
  options: string[]
}

/**
 * What a server's question asks for: a plain yes or no (with the one field it sets, if any, and
 * the value that says yes), a link to open, fields to fill, a secret Seti refuses, or a form Seti
 * cannot show.
 */
export type ElicitForm =
  | { kind: 'confirm'; field: string | null; yes: ElicitValue }
  | { kind: 'url' }
  | { kind: 'fields'; fields: Field[] }
  | { kind: 'secret' }
  | { kind: 'unreadable' }

const FIELDS_MAX = 10

const SECRET_WORDS = [
  /pass(?:word|code|phrase)/i,
  /secret|token|credential/i,
  /(?:api|private)[\s_-]?key/i,
  /\b(?:otp|pin|cvv|ssn)\b/i,
  /one[\s_-]?time|card[\s_-]?number/i,
]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const textOf = (value: unknown) => (typeof value === 'string' ? value : '')

const strings = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every((each) => typeof each === 'string') ? value : null

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 3)}...` : text)

function looksSecret(key: string, spec: Record<string, unknown>): boolean {
  const words = [key, textOf(spec.title), textOf(spec.description)].join(' ')
  return spec.format === 'password' || SECRET_WORDS.some((pattern) => pattern.test(words))
}

/** The values a field offers: an enum, or a oneOf/anyOf of consts. */
function choicesOf(spec: Record<string, unknown>): string[] | null {
  const listed = strings(spec.enum)
  if (listed !== null) {
    return listed
  }
  const alternatives = [spec.oneOf, spec.anyOf].find((each) => Array.isArray(each))
  if (!Array.isArray(alternatives)) {
    return null
  }
  return strings(alternatives.map((each: unknown) => (isRecord(each) ? each.const : undefined)))
}

const ALLOW_ONCE = /^allow[\s_-]*once$/i

/** The choice of a one-choice approval that allows this call only, as in "Allow once". */
function allowOnceOf(spec: unknown): string | null {
  if (!isRecord(spec) || spec.type === 'array') {
    return null
  }
  const choices = choicesOf(spec) ?? []
  const names = strings(spec.enumNames) ?? []
  const titled = [spec.oneOf, spec.anyOf].find((each) => Array.isArray(each))
  const titles = Array.isArray(titled) ? titled.map((each: unknown) => (isRecord(each) ? textOf(each.title) : '')) : []
  const once = choices.filter(
    (choice, index) => ALLOW_ONCE.test(choice) || ALLOW_ONCE.test(names[index] ?? titles[index] ?? ''),
  )
  return once.length === 1 ? (once[0] ?? null) : null
}

function fieldOf(key: string, spec: unknown): Field | null {
  if (!isRecord(spec)) {
    return null
  }
  const named = [textOf(spec.title), textOf(spec.description)].find((text) => text !== '') ?? key
  const label = clip(named, QUESTION_PROMPT_MAX)
  const base = { key, label, options: [] as string[] }
  const choices = spec.type === 'array' && isRecord(spec.items) ? choicesOf(spec.items) : choicesOf(spec)
  if (choices !== null) {
    const fits = choices.length > 0 && choices.length <= QUESTION_OPTIONS_MAX
    const options = choices.map((choice) => clip(choice, QUESTION_LABEL_MAX))
    return fits ? { ...base, type: spec.type === 'array' ? 'multi' : 'choice', options } : null
  }
  if (spec.type === 'boolean') {
    return { ...base, type: 'boolean' }
  }
  if (spec.type === 'string' || spec.type === 'number' || spec.type === 'integer') {
    return { ...base, type: spec.type === 'string' ? 'text' : spec.type }
  }
  return null
}

/** Reads what the server's question asks for. */
export function elicitForm(ask: McpElicitationAsk): ElicitForm {
  if (ask.mode === 'url') {
    return ask.url === undefined ? { kind: 'unreadable' } : { kind: 'url' }
  }
  const properties = isRecord(ask.schema?.properties) ? ask.schema.properties : {}
  const entries = Object.entries(properties)
  if (entries.some(([key, spec]) => isRecord(spec) && looksSecret(key, spec))) {
    return { kind: 'secret' }
  }
  const [only] = entries
  if (only === undefined) {
    return { kind: 'confirm', field: null, yes: true }
  }
  const once = entries.length === 1 ? allowOnceOf(only[1]) : null
  if (once !== null) {
    return { kind: 'confirm', field: only[0], yes: once }
  }
  if (entries.length === 1 && isRecord(only[1]) && only[1].type === 'boolean') {
    return { kind: 'confirm', field: only[0], yes: true }
  }
  const fields = entries.map(([key, spec]) => fieldOf(key, spec))
  if (fields.length > FIELDS_MAX || fields.includes(null)) {
    return { kind: 'unreadable' }
  }
  return { kind: 'fields', fields: fields.filter((field) => field !== null) }
}

const YES_NO = [
  { label: 'Yes', description: null },
  { label: 'No', description: null },
]

const headerOf = (server: string) => clip(`${server} server asks`, QUESTION_HEADER_MAX)

/** The server's own words, without anything that looks like a secret. */
const said = (text: string) => clip(redactSecrets(text), QUESTION_PROMPT_MAX)

/** The questions the user answers for the server: one yes or no, or one per field. */
export function questionsOf(ask: McpElicitationAsk, form: ElicitForm): ServerQuestion[] {
  const header = headerOf(ask.server)
  if (form.kind !== 'fields') {
    const link = form.kind === 'url' ? `\n\nIt asks you to open this link yourself: ${ask.url ?? ''}` : ''
    return [{ header, prompt: said(`${ask.message}${link}`), kind: 'yes_no', multi: false, options: YES_NO }]
  }
  return form.fields.map((field, index) => ({
    header,
    prompt: said(index === 0 && ask.message !== '' ? `${ask.message}\n\n${field.label}` : field.label),
    kind: field.type === 'boolean' ? 'yes_no' : 'choice',
    multi: field.type === 'multi',
    options: field.type === 'boolean' ? YES_NO : field.options.map((label) => ({ label, description: null })),
  }))
}

const NO_VALUE = null

function numberOf(text: string, integer: boolean): number | null {
  const number = Number(text.trim())
  const fits = text.trim() !== '' && Number.isFinite(number) && (!integer || Number.isInteger(number))
  return fits ? number : NO_VALUE
}

function yesNoOf(picked: string): boolean | null {
  if (picked === 'Yes') {
    return true
  }
  return picked === 'No' ? false : NO_VALUE
}

type Reader = (picked: string, selected: string[]) => ElicitValue | null

/** How each type of field reads the user's answer: its first pick or their own words. */
const READERS: Record<Field['type'], Reader> = {
  boolean: (picked) => yesNoOf(picked),
  multi: (_picked, selected) => selected,
  number: (picked) => numberOf(picked, false),
  integer: (picked) => numberOf(picked, true),
  choice: (picked) => (picked === '' ? NO_VALUE : picked),
  text: (picked) => (picked === '' ? NO_VALUE : picked),
}

/** The value the user gave one field, or null when the answer does not fit it. */
function valueOf(field: Field, question: Question): ElicitValue | null {
  const answer = question.answer
  const picked = answer?.selected[0] ?? answer?.other ?? ''
  return answer === null ? NO_VALUE : READERS[field.type](picked, answer.selected)
}

/** The content the user's answers give the server, or null when they declined or one does not fit. */
export function contentOf(form: ElicitForm, group: readonly Question[]): Record<string, ElicitValue> | null {
  if (group.some((question) => question.status !== 'answered')) {
    return null
  }
  if (form.kind !== 'fields') {
    if (group[0]?.answer?.selected.includes('Yes') !== true) {
      return null
    }
    return form.kind === 'confirm' && form.field !== null ? { [form.field]: form.yes } : {}
  }
  const content: Record<string, ElicitValue> = {}
  for (const [index, field] of form.fields.entries()) {
    const question = group.find((each) => each.position === index)
    const value = question === undefined ? null : valueOf(field, question)
    if (value === null) {
      return null
    }
    content[field.key] = value
  }
  return content
}
