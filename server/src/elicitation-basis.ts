import { SHARED_TOOL_SERVER, type McpElicitationAsk } from '@seti/shared'
import { storedRuleAllowing } from './ask-rule-held.js'
import { takeUserAllowed } from './call-allowed.js'
import { tasks } from './db.js'
import type { ElicitForm } from './elicitation-form.js'
import { taskMcpServers } from './mcp-selection.js'
import { takeRuleAllowed } from './rule-notes.js'

/** Why Seti said yes for the user: their Allow in a request, or an Allow rule they keep in Seti. */
export type Basis =
  { basis: 'user_allow' } | { basis: 'user_rule'; rule: string; rule_id: number; rule_scope: 'global' | 'agent' }

/** A server's name as a runtime writes it inside its tool names, as Claude Code does. */
const toolName = (server: string) => server.replace(/[^\w-]/g, '_')

const toolPrefix = (server: string) => `mcp__${toolName(server)}__`

/** One running call of the server that asked. */
export interface RunningCall {
  id: string
  tool: string
}

/** The one call of this server still running when it asked, or null when there is none or several. */
export function callOf(ask: McpElicitationAsk): RunningCall | null {
  const running = ask.calls.filter((call) => call.tool.startsWith(toolPrefix(ask.server)))
  const [only] = running
  return running.length === 1 && only !== undefined ? only : null
}

/** Whether another server's tool names could start as this server's do, or this one's as its. */
function clashes(server: string, other: string): boolean {
  const mine = toolName(server)
  const theirs = toolName(other)
  return other !== server && (mine === theirs || mine.startsWith(`${theirs}__`) || theirs.startsWith(`${mine}__`))
}

/** Whether a running call's tool name can only be the asking server's, among the task's servers. */
async function unambiguous(taskId: string, server: string): Promise<boolean> {
  const listed = await taskMcpServers(taskId, false).catch(() => null)
  const names = listed === null ? null : [...listed.map((one) => one.name), 'seti', SHARED_TOOL_SERVER]
  return names !== null && !names.some((other) => clashes(server, other))
}

/** A confirmation with nothing to set, or the one "Allow once" choice: never a flag of its own. */
const pureConfirm = (form: ElicitForm) =>
  form.kind === 'confirm' && (form.field === null || typeof form.yes === 'string')

/** The yes of the rule noted for the call, if the same rule still lets that call run now. */
async function ruleBasis(taskId: string, form: ElicitForm, call: RunningCall): Promise<Basis | null> {
  const note = takeRuleAllowed(taskId, call.id)
  const task = note === null ? undefined : await tasks.get(taskId)
  if (note === null || task === undefined || note.tool !== call.tool || !pureConfirm(form)) {
    return null
  }
  const still = await storedRuleAllowing(task, { tool: note.tool, input: note.input, id: call.id }).catch(() => null)
  return still === note.rule.id
    ? { basis: 'user_rule', rule: note.rule.text, rule_id: note.rule.id, rule_scope: note.rule.scope }
    : null
}

/**
 * The user's yes to the one running call a plain confirmation asks about: their Allow in a
 * request, or, for a pure confirmation, the Allow rule that let it run if it still does. Null
 * when neither holds or the call's tool name could belong to another of the task's servers.
 */
export async function basisOf(
  taskId: string,
  { ask, form, call }: { ask: McpElicitationAsk; form: ElicitForm; call: RunningCall },
): Promise<Basis | null> {
  const basis = takeUserAllowed(taskId, call.id)
    ? ({ basis: 'user_allow' } satisfies Basis)
    : await ruleBasis(taskId, form, call)
  return basis !== null && (await unambiguous(taskId, ask.server)) ? basis : null
}
