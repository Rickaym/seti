import { serverDisplayName, type RequestPlain } from '@seti/shared'
import { toolAction } from '../outward-detail.js'
import { oneLineName, shownMessage } from './plain-message.js'

/** Tool verbs that only read, so a call of one takes Yes and No on a notification. */
const READ_VERBS = new Set(['list', 'get', 'search', 'read', 'find', 'query', 'fetch', 'view', 'count', 'whoami'])
/** Argument keys that name what a call acts on, most telling first. */
const FACT_KEYS = [
  'title',
  'name',
  'subject',
  'query',
  'id',
  'issue',
  'issue_id',
  'task_id',
  'team',
  'project',
  'channel',
  'channel_id',
  'to',
  'recipient',
  'repo',
  'repository',
  'list_id',
  'status',
  'state',
]
/** Argument keys that carry the text a call writes, such as `body` or `comment_text`. */
const BODY_KEY = /^(?:\w+_)?(?:body|description|content|text|message|comment|markdown)$/
const FACTS_SHOWN = 3
/** Words that make a call more than a read wherever they stand in its name. */
const WRITE_WORDS =
  /\b(and|send|share|post|publish|create|add|save|set|update|edit|delete|remove|trash|move|transfer|merge|run|invite)\b/

/** A tool's action as words: `save_issue` and `saveIssue` read as `Save issue`. */
export function actionWords(action: string): string {
  const words = action
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[_\-\s]+/)
    .filter((word) => word !== '')
    .map((word) => word.toLowerCase())
  const line = words.join(' ')
  return line === '' ? 'Use a tool' : `${line.charAt(0).toUpperCase()}${line.slice(1)}`
}

const scalar = (value: unknown): string | null => {
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return typeof value === 'string' && value.trim() !== '' ? oneLineName(value, 40) : null
}

/** The first few telling arguments as `key: "value"`, and how many others stay under Details. */
function factsOf(input: Record<string, unknown>, body: string | null): string | null {
  const shown = FACT_KEYS.flatMap((key) => {
    const value = scalar(input[key])
    return value === null ? [] : [`${key}: "${value}"`]
  }).slice(0, FACTS_SHOWN)
  const rest = Object.keys(input).length - shown.length - (body === null ? 0 : 1)
  const more = rest > 0 ? [`${String(rest)} more argument${rest === 1 ? '' : 's'} under Details`] : []
  const facts = [...shown, ...more]
  return facts.length === 0 ? null : facts.join(', ')
}

/**
 * Any MCP call in a tidy form when no entry knows its tool: the action in words and the server's
 * name ("Save issue in Linear"), the few arguments that say what it acts on, the count of the
 * others, and a text it writes as its message. Every argument stays under Details. A call whose
 * verb only reads is quick; any other is not.
 */
export function plainMcp(tool: string, input: Record<string, unknown>): RequestPlain | null {
  const [prefix, server, ...rest] = tool.split('__')
  const name = rest.join('__')
  if (prefix !== 'mcp' || server === undefined || name === '') {
    return null
  }
  const action = actionWords(toolAction(server, name))
  const key = Object.keys(input).find(
    (one) => BODY_KEY.test(one) && typeof input[one] === 'string' && input[one].trim() !== '',
  )
  const body = key === undefined ? null : String(input[key])
  const message = body === null ? null : shownMessage(body)
  const facts = factsOf(input, body)
  const hidden = message?.hid === true ? 'Hidden characters removed here' : null
  const note = [facts, hidden].filter((part) => part !== null).join('. ')
  const lower = action.toLowerCase()
  const reads = READ_VERBS.has(lower.split(' ')[0] ?? '') && !WRITE_WORDS.test(lower)
  return {
    actions: [{ text: `${action} in ${serverDisplayName(server)}`, title: null, quoted: false }],
    note: note === '' ? null : note,
    warn: hidden !== null,
    quick: reads && message === null,
    message: message?.text ?? null,
    sends: false,
    edit: null,
    email: null,
    others: 0,
    steps: null,
    accounted: false,
  }
}
