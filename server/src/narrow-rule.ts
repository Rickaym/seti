import { permissionRuleText, type PermissionCaution, type PermissionRequestKind } from '@seti/shared'
import { looksLikeSend } from './policy/cli-send.js'
import { parseRule, type RuleTarget } from './policy/rule-parse.js'
import { ruleEffects } from './rule-effects.js'
import { permissionRequests } from './store/permissions.js'

/** The user allowed this many of the agent's calls with one narrowest rule before it is offered. */
const NARROW_AFTER = 3

const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

/** Seti's own tool servers, whose calls reach settings, credentials and connections. */
const OWN_SERVERS = new Set(['seti', 'shared'])

/** Characters a command rule reads as a wildcard, or that could close the rule early. */
const COMMAND_CHARS = /[*?()\n\r]/

/** Characters a path rule reads as a glob, a negation or an escape. */
const PATH_CHARS = /[*?[\]{}\\!\n\r]/

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)

function hostOf(url: string | null): string | null {
  try {
    return url === null ? null : new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

/** The rule tool a file call's path rule takes, or null for a tool with no path rule. */
function pathTool(tool: string): 'Edit' | 'Read' | null {
  if (FILE_TOOLS.has(tool)) {
    return 'Edit'
  }
  return tool === 'Read' ? 'Read' : null
}

/** The one absolute file a file call names, as a path rule, or null. */
function fileRule(tool: string, input: Record<string, unknown>): string | null {
  const file = text(input.file_path)
  const kind = pathTool(tool)
  if (file === null || kind === null || !file.startsWith('/') || PATH_CHARS.test(file)) {
    return null
  }
  return `${kind}(/${file})`
}

/** The narrowest rule text for the call, before it is checked to read back as exactly that. */
function candidate(tool: string, input: Record<string, unknown>): string | null {
  if (tool.startsWith('mcp__')) {
    return OWN_SERVERS.has(tool.split('__')[1] ?? '') ? null : tool
  }
  const command = tool === 'Bash' ? text(input.command) : null
  if (command !== null) {
    return COMMAND_CHARS.test(command) || looksLikeSend(command) ? null : `Bash(${command.trim()})`
  }
  const host = tool === 'WebFetch' ? hostOf(text(input.url)) : null
  return host === null ? fileRule(tool, input) : `WebFetch(domain:${host})`
}

/** Whether the rule reads back as exactly what it was built from: one command, path, host or tool. */
function readsExactly(rule: string, target: RuleTarget): boolean {
  const inner = rule.slice(rule.indexOf('(') + 1, -1)
  if (target.type === 'command' || target.type === 'path') {
    return target.pattern === inner
  }
  if (target.type === 'domain') {
    return `domain:${target.pattern}` === inner
  }
  return target.type === 'mcp' && target.tool !== null && !/[*?]/.test(target.tool)
}

/**
 * The narrowest rule the rule grammar has for the call: its exact command, its one file, its
 * host or its one MCP tool. Null where that rule would read as a wildcard or a pattern, for a
 * send's command line, for Seti's own tools, and for any other tool.
 */
export function narrowShape(tool: string, input: Record<string, unknown>): string | null {
  const rule = candidate(tool, input)
  if (rule === null || !permissionRuleText.safeParse(rule).success) {
    return null
  }
  return readsExactly(rule, parseRule(rule)) ? rule : null
}

/** What a request asks, as far as the narrow offer reads it. */
interface NarrowAsk {
  tool: string
  input: Record<string, unknown>
  kind: PermissionRequestKind
  caution?: PermissionCaution | undefined
  suggestions: readonly string[]
}

/** Whether Seti knows the MCP tool sends or deletes, which never gets an offer. */
async function sendsOrDeletes(rule: string): Promise<boolean> {
  return rule.startsWith('mcp__') && (await ruleEffects([rule])).length > 0
}

/**
 * The call's narrowest rule, which counts the user's allows, and the rule the request offers:
 * that one, once the user allowed the agent's same call `NARROW_AFTER` times as it was asked,
 * where the request offers Always with broader rules. A call an Ask rule holds, a repeat, a
 * review and a send or delete get no offer.
 */
export async function narrowOffer(
  taskId: string,
  ask: NarrowAsk,
): Promise<{ shape: string | null; narrow: string | null }> {
  const shape = ask.kind === 'tool' ? narrowShape(ask.tool, ask.input) : null
  const offerable =
    shape !== null && ask.caution !== 'ask_rule' && ask.suggestions.length > 0 && !ask.suggestions.includes(shape)
  if (!offerable || (await permissionRequests.allowedLike(taskId, shape)) < NARROW_AFTER) {
    return { shape, narrow: null }
  }
  return { shape, narrow: (await sendsOrDeletes(shape)) ? null : shape }
}
