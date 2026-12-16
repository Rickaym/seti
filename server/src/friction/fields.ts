import { createHash } from 'node:crypto'
import { countableHost, type FrictionFields } from '@seti/shared'
import { canonicalJson } from '../pollers/items.js'
import { simpleCommands } from '../shell-commands.js'
import { FRICTION } from './thresholds.js'

/** An argument name as schemas write them, letters and underscores; anything else may be a value. */
const KEY = /^[A-Za-z][A-Za-z_]{0,39}$/
/** A program kept in a prefix: a plain lowercase word, so no path, flag or value. */
const PROGRAM = /^[a-z][a-z0-9_-]{0,23}$/
/** A command word after the program: lowercase letters only, as a digit may mean an id or value. */
const WORD = /^[a-z][a-z-]{0,23}$/
const TOOL = /^[A-Za-z0-9][\w.:-]{0,99}$/

/**
 * Programs whose next words name a command rather than a value, and how many words a prefix of
 * theirs keeps; any other program keeps its name alone.
 */
const COMMAND_WORDS: Readonly<Record<string, number>> = {
  apt: 2,
  aws: 3,
  az: 3,
  brew: 2,
  bun: 2,
  cargo: 2,
  docker: 2,
  gcloud: 3,
  gh: 3,
  git: 2,
  go: 2,
  helm: 2,
  kubectl: 2,
  npm: 2,
  npx: 2,
  pip: 2,
  pnpm: 2,
  podman: 2,
  seti: 2,
  systemctl: 2,
  terraform: 2,
  uv: 2,
  yarn: 2,
}

/** How many command words a prefix of the program keeps: one for a program with no commands. */
export const commandWords = (program: string): number => COMMAND_WORDS[program] ?? 1

/** The issue codes zod and JSON Schema validators report, which name what was wrong, not a value. */
const ISSUE_CODES = new Set([
  'invalid_type',
  'too_big',
  'too_small',
  'invalid_enum_value',
  'invalid_value',
  'invalid_union',
  'invalid_string',
  'invalid_format',
  'invalid_literal',
  'invalid_key',
  'invalid_element',
  'unrecognized_keys',
  'not_multiple_of',
  'custom',
])

/** The codes that say the arguments themselves were wrong, so a changed retry fixes them. */
const VALIDATION_CODES = new Set([...ISSUE_CODES, '-32602', 'input_validation'])

export const isValidation = (fields: FrictionFields): boolean =>
  fields.code !== undefined && VALIDATION_CODES.has(fields.code)

/** The system error codes kept from an error, a fixed list so no other word ever passes. */
const ERRNO = new Set([
  'EACCES',
  'EADDRINUSE',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'EEXIST',
  'EISDIR',
  'ENOENT',
  'ENOSPC',
  'ENOTDIR',
  'ENOTEMPTY',
  'ENOTFOUND',
  'EPERM',
  'ETIMEDOUT',
])

const ISSUE_CODE = /"code"\s*:\s*"([a-z_]{3,30})"/
const ISSUE_PATH = /"path"\s*:\s*(\[[^\]]{0,300}\])/
const ISSUE_LIMIT = /"(?:maximum|minimum|exact)"\s*:\s*(\d{1,9})\b/
const JSON_RPC = /\bMCP error (-32\d{3})\b/
const INPUT_VALIDATION = /\bInputValidationError\b/
const HTTP = /\b(?:HTTP(?:\/[\d.]+)?|status(?: code)?:?)\s+([1-5]\d\d)\b/i
const ERRNO_WORD = /\b(E[A-Z_]{2,15})\b/

const hash = (value: unknown): string =>
  createHash('sha256')
    .update(canonicalJson(value ?? null))
    .digest('hex')
    .slice(0, 16)

/** A tool name as the ledger keeps it; anything unusual is `other`. */
export const frictionTool = (name: string): string => (TOOL.test(name) ? name : 'other')

/** A call's arguments as hashes by name, so two calls compare without keeping a value. */
export interface CallShape {
  hash: string
  keys: ReadonlyMap<string, string>
}

export function callShape(input: unknown): CallShape {
  const keys = new Map<string, string>()
  if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    for (const [key, value] of Object.entries(input)) {
      keys.set(KEY.test(key) ? key : '?', hash(value))
    }
  }
  return { hash: hash(input), keys }
}

/** The argument names whose values differ, or that one call has and the other lacks, sorted. */
export function changedKeys(before: CallShape, after: CallShape): string[] {
  const names = new Set([...before.keys.keys(), ...after.keys.keys()])
  return [...names].filter((key) => before.keys.get(key) !== after.keys.get(key)).sort((a, b) => a.localeCompare(b))
}

/**
 * A command's program and, for a program with commands such as git or gh, the plain words that
 * name the command: `gh pr merge`, `rm`. Past `cd`, wrappers and assignments; never a value.
 */
export function commandPrefix(command: string): string | null {
  let words: string[] = []
  try {
    words = simpleCommands(command).find((one) => one.words[0] !== 'cd' && one.words.length > 0)?.words ?? []
  } catch {
    return null
  }
  const kept: string[] = []
  const most = Math.min(FRICTION.prefixWords, commandWords(words[0] ?? ''))
  for (const [index, word] of words.slice(0, most).entries()) {
    if (!(index === 0 ? PROGRAM : WORD).test(word)) {
      break
    }
    kept.push(word)
  }
  return kept.length === 0 ? null : kept.join(' ')
}

/** The command a shell call runs, from a tool input. */
export function commandOf(input: unknown): string | null {
  const command = typeof input === 'object' && input !== null ? (input as { command?: unknown }).command : undefined
  return typeof command === 'string' ? command : null
}

/** An issue path in the argument names the call used: `paths`, `options.#`; null when unsure. */
function issuePath(raw: string, keys: ReadonlySet<string>): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return null
  }
  const [first, ...rest] = parsed as unknown[]
  if (typeof first !== 'string' || !keys.has(first)) {
    return null
  }
  return [first, ...rest.map((part) => (typeof part === 'number' ? '#' : '*'))].join('.')
}

function issueFields(text: string, keys: ReadonlySet<string>): FrictionFields {
  const code = ISSUE_CODE.exec(text)?.[1]
  if (code === undefined || !ISSUE_CODES.has(code)) {
    return {}
  }
  const rawPath = ISSUE_PATH.exec(text)?.[1]
  const path = rawPath === undefined ? null : issuePath(rawPath, keys)
  const limit = ISSUE_LIMIT.exec(text)?.[1]
  return { code, ...(path === null ? {} : { path }), ...(limit === undefined ? {} : { limit: Number(limit) }) }
}

function otherCode(text: string): FrictionFields {
  if (INPUT_VALIDATION.test(text)) {
    return { code: 'input_validation' }
  }
  const rpc = JSON_RPC.exec(text)?.[1]
  if (rpc !== undefined) {
    return { code: rpc }
  }
  const errno = ERRNO_WORD.exec(text)?.[1]
  return errno !== undefined && ERRNO.has(errno) ? { code: errno } : {}
}

/**
 * The structured fields of a failed call's error: an issue code with the argument path and
 * limit, a JSON-RPC or system error code, an HTTP status and the exit code. The text itself is
 * read here and never kept; a field is kept only when it matches a fixed form.
 */
export function errorFields(text: string, exitCode: number | undefined, shape: CallShape): FrictionFields {
  const head = text.slice(0, 4000)
  const issue = issueFields(head, new Set(shape.keys.keys()))
  const code = issue.code === undefined ? otherCode(head) : issue
  const http = HTTP.exec(head)?.[1]
  return {
    ...code,
    ...(http === undefined ? {} : { http: Number(http) }),
    ...(exitCode === undefined || !Number.isInteger(exitCode) ? {} : { exit: exitCode }),
  }
}

/** A host as the ledger keeps it: a plain lowercase name or address, else null. */
export function frictionHost(host: unknown): string | null {
  if (typeof host !== 'string') {
    return null
  }
  const lower = host.toLowerCase()
  return countableHost(lower) ? lower : null
}

export const frictionPort = (port: unknown): number | undefined =>
  typeof port === 'number' && Number.isInteger(port) && port > 0 && port < 65_536 ? port : undefined

/** A signature's key: its kind, tool and fields in a fixed order. */
export const signatureKey = (kind: string, tool: string | null, fields: FrictionFields): string =>
  canonicalJson({ kind, tool, fields })
