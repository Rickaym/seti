import type { SetiControlLevel, Task } from '@seti/shared'
import { SETI_TOOLS, setiToolNamed as named } from './catalog.js'
import { KNOWLEDGE_TOOLS } from './knowledge.js'
import { modActionTools } from './mod-actions.js'
import { PEER_TOOLS } from './peers.js'
import { ASK_TOOLS, REQUEST_TOOLS } from './requests.js'
import { OPINION_TOOLS } from './second-opinion.js'
import { SELF_TOOLS } from './self.js'
import { HANDOFF_TOOLS, RECEIPT_READ } from './team.js'
import type { SetiTool } from './tool.js'
import { MESSAGE_WORKER } from './worker-messages.js'
import { ON_SELF_OR_WORKER, WORKER_READS, WORKER_TOOLS, type Leading } from './workers.js'

/** Tools every agent gets at any level: its status line, file handoffs, questions and peers. */
export const EVERY_AGENT: readonly SetiTool[] = [...SELF_TOOLS, ...HANDOFF_TOOLS, ...ASK_TOOLS, ...PEER_TOOLS]

/** Tools that act on one agent, by the argument that names it; at Self that agent is the caller. */
export const ON_ONE_AGENT: Readonly<Record<string, string>> = {
  get_task: 'task',
  agent_access: 'task',
  list_processes: 'task',
  stop_process: 'task',
  list_subtasks: 'task',
  get_subtask: 'task',
  find_in_transcript: 'task',
  rename_agent: 'task',
  pin_agent: 'task',
  set_agent_color: 'task',
  set_update_mode: 'task',
  link_pr: 'task',
  unlink_pr: 'task',
  link_context_pack: 'task',
  unlink_context_pack: 'task',
  set_agent_role: 'task',
  set_agent_group_chat: 'task',
  subscribe_channel: 'subscriber',
  unsubscribe_channel: 'subscriber',
}

/** Tools that read Seti and reach no agent, so a Self agent knows what Seti offers. */
export const READS_SETI: readonly string[] = [
  'get_memory_cap',
  'get_security_settings',
  'list_context_packs',
  'get_context_pack',
  'list_context_files',
  'read_context_file',
  'list_channels',
  'get_channel',
  'list_mcp_servers',
  'list_plugins',
]

const argsOf = (args: unknown): Record<string, unknown> =>
  typeof args === 'object' && args !== null ? { ...(args as Record<string, unknown>) } : {}

/** The tool without the argument that names an agent: Seti fills in the caller instead. */
function onCaller(entry: SetiTool, key: string): SetiTool {
  const keep = (args: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(args).filter(([name]) => name !== key))
  return {
    ...entry,
    description: `${entry.description} At Seti control Self it acts on you.`,
    input: keep(entry.input) as SetiTool['input'],
    call: async (args, ctx) => entry.call({ ...keep(argsOf(args)), [key]: ctx.caller.id }, ctx),
  }
}

/** Self's tools that act on the caller alone: all a worker gets at Self, besides its message. */
const ON_ITSELF: readonly SetiTool[] = [
  ...EVERY_AGENT,
  ...REQUEST_TOOLS,
  ...OPINION_TOOLS,
  ...KNOWLEDGE_TOOLS,
  ...Object.entries(ON_ONE_AGENT).map(([name, key]) => onCaller(named(name), key)),
  ...READS_SETI.map(named),
]

/** Self for an agent no agent started: its own tools, its reads open to its workers, and theirs. */
const SELF_LEVEL: readonly SetiTool[] = [
  ...ON_ITSELF.filter((entry) => ON_SELF_OR_WORKER[entry.name] === undefined),
  ...WORKER_READS,
  ...WORKER_TOOLS,
  MESSAGE_WORKER,
]

/** A worker at Self: its own tools and a message to its lead, never the tools that start agents. */
const WORKER_AT_SELF: readonly SetiTool[] = [...ON_ITSELF, MESSAGE_WORKER]

const FULL_LEVEL: readonly SetiTool[] = [
  ...EVERY_AGENT,
  ...REQUEST_TOOLS,
  ...OPINION_TOOLS,
  ...KNOWLEDGE_TOOLS,
  ...SETI_TOOLS,
]

/** The tools that start agents, which an agent has only while its Workers switch is on. */
export const STARTS_AGENTS: ReadonlySet<string> = new Set(['start_task', 'start_agent_from_pr'])

const startingNone = (tools: readonly SetiTool[]) => tools.filter((entry) => !STARTS_AGENTS.has(entry.name))

const SELF_BY_LEADING: Record<Leading, readonly SetiTool[]> = {
  starts: SELF_LEVEL,
  keeps: startingNone(SELF_LEVEL),
  none: ON_ITSELF,
}

/**
 * One agent's seti tools by its Seti control level and how it leads workers, with those of the
 * mods that are on. Only an agent that starts workers gets the tools that start agents; at Self
 * one that keeps workers still reaches them, and a worker gets a message to its lead instead.
 */
export function toolsForAgent(
  task: Pick<Task, 'seti_control' | 'delegated_by'>,
  leading: Leading,
): readonly SetiTool[] {
  switch (task.seti_control) {
    case 'off':
      return [...EVERY_AGENT, RECEIPT_READ]
    case 'self':
      return [
        ...(task.delegated_by === null ? SELF_BY_LEADING[leading] : WORKER_AT_SELF),
        RECEIPT_READ,
        ...modActionTools('self'),
      ]
    case 'full':
      return [...(leading === 'starts' ? FULL_LEVEL : startingNone(FULL_LEVEL)), ...modActionTools('full')]
  }
}

const PEERS = new Set(PEER_TOOLS.map((entry) => entry.name))
const LEAN = new Set(
  [...EVERY_AGENT, ...REQUEST_TOOLS]
    .map((entry) => entry.name)
    .filter((name) => !PEERS.has(name))
    .concat('get_task', 'read_team_chat'),
)

/** What an agent keeps on a small model window: itself, its files, questions and requests. */
export const leanToolsForAgent = (
  task: Pick<Task, 'seti_control' | 'delegated_by'>,
  leading: Leading,
): readonly SetiTool[] => toolsForAgent(task, leading).filter((entry) => LEAN.has(entry.name))

/** The seti tools of an agent at this level that no agent started, with its Workers switch on. */
export const toolsFor = (level: SetiControlLevel): readonly SetiTool[] =>
  toolsForAgent({ seti_control: level, delegated_by: null }, 'starts')
