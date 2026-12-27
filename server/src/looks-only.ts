import type { ToolCall, ToolKind } from '@seti/shared'
import { isOutward, shellCommand } from './outward.js'
import { commandShape } from './policy/shell-forms.js'
import { splitShell } from './policy/shell-split.js'

/** Kinds that only look, once a call that reaches outside is left out. */
const LOOKING_KINDS: ReadonlySet<ToolKind> = new Set<ToolKind>(['read', 'search', 'web', 'think', 'mcp'])

/** Programs that only look, whatever their arguments. */
const LOOKS = new Set(
  (
    'ls cat head tail wc stat du df diff echo printf pwd which grep rg find jq sort uniq cut tr date sleep ' +
    'test [ true cd ps pgrep uptime free'
  ).split(' '),
)

/** Programs that only look with one of these as their first word. */
const LOOKING_COMMANDS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['git', new Set(['status', 'log', 'diff', 'show', 'ls-files', 'rev-parse', 'blame', 'fetch', 'ls-remote'])],
  ['kubectl', new Set(['get', 'describe', 'logs', 'top'])],
  ['docker', new Set(['ps', 'logs', 'inspect', 'images'])],
  ['systemctl', new Set(['status', 'is-active', 'list-units', 'show'])],
])

/** Options before the first word that name a place and take a value. */
const PLACE_OPTIONS = new Set(['-C', '-n', '--namespace', '--context'])

const GH_LOOKS = new Set(['view', 'list', 'status', 'checks', 'diff', 'watch'])
const GH_API_WRITES = /^(-[XfF]|--(method|field|raw-field|input)(=|$))/
/** curl options that send a body, pick a method, write a file or read options from one. */
const CURL_WRITES = /^(-[A-Za-z]*[dFTXoOcK]|--(data|form|json|upload|request|output|remote|config|cookie-jar))/
const TO_NOWHERE = / -[A-Za-z]*o \/dev\/null(?= |$)/

function firstWord(args: readonly string[]): string {
  let at = 0
  while (PLACE_OPTIONS.has(args[at] ?? '')) {
    at += 2
  }
  return args[at] ?? ''
}

function programLooks([program = '', ...args]: readonly string[]): boolean {
  if (args.some((arg) => arg.startsWith('--output'))) {
    return false
  }
  if (program === 'gh') {
    return args[0] === 'api' ? !args.some((arg) => GH_API_WRITES.test(arg)) : GH_LOOKS.has(args[1] ?? '')
  }
  if (program === 'curl') {
    const kept = ` ${args.join(' ')}`.replace(TO_NOWHERE, '').split(' ')
    return !kept.some((arg) => CURL_WRITES.test(arg))
  }
  return LOOKS.has(program) || LOOKING_COMMANDS.get(program)?.has(firstWord(args)) === true
}

function lineLooks(line: string): boolean {
  const { all, deep } = splitShell(line)
  return (
    !deep &&
    all.every((part) => {
      const { words, redirects, exactOnly } = commandShape(part)
      return !exactOnly && redirects.every(({ dir }) => dir === 'in') && programLooks(words)
    })
  )
}

function shellLooks(call: ToolCall): boolean {
  if (call.shell?.action === 'output') {
    return true
  }
  const command = shellCommand(call)
  return command !== '' && call.shell?.background !== true && lineLooks(command)
}

/**
 * Whether a tool call plainly only looks. Anything Seti cannot tell, such as a script or a
 * program not listed, counts as doing something.
 */
export function looksOnly(call: ToolCall): boolean {
  return !isOutward(call) && (call.kind === 'shell' ? shellLooks(call) : LOOKING_KINDS.has(call.kind))
}
