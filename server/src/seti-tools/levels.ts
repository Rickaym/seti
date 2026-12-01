import type { SetiControlLevel, Task } from '@seti/shared'
import { SETI_TOOLS, setiToolNamed as named } from './catalog.js'
import { KNOWLEDGE_TOOLS } from './knowledge.js'
import { modActionTools } from './mod-actions.js'
import { ASK_TOOLS, REQUEST_TOOLS } from './requests.js'
import { OPINION_TOOLS } from './second-opinion.js'
import { SELF_TOOLS } from './self.js'
import { HANDOFF_TOOLS } from './team.js'
import type { SetiTool } from './tool.js'
import { MESSAGE_WORKER } from './worker-messages.js'
import { ON_SELF_OR_WORKER, WORKER_READS, WORKER_TOOLS } from './workers.js'

/** Tools every agent gets at any level: its own status line, file handoffs and questions. */
export const EVERY_AGENT: readonly SetiTool[] = [...SELF_TOOLS, ...HANDOFF_TOOLS, ...ASK_TOOLS]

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
  'list_repos',
  'get_repo',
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

const SELF_LEVEL: readonly SetiTool[] = [
  ...EVERY_AGENT,
  ...REQUEST_TOOLS,
  ...OPINION_TOOLS,
  ...KNOWLEDGE_TOOLS,
  ...Object.entries(ON_ONE_AGENT).map(([name, key]) => onCaller(named(name), key)),
  ...READS_SETI.map(named),
]

/** Self's tools with its reads open to the caller's workers, and the tools that run workers. */
const WORKERS_LEVEL: readonly SetiTool[] = [
  ...SELF_LEVEL.filter((entry) => ON_SELF_OR_WORKER[entry.name] === undefined),
  ...WORKER_READS,
  ...WORKER_TOOLS,
  MESSAGE_WORKER,
]

const FULL_LEVEL: readonly SetiTool[] = [
  ...EVERY_AGENT,
  ...REQUEST_TOOLS,
  ...OPINION_TOOLS,
  ...KNOWLEDGE_TOOLS,
  ...SETI_TOOLS,
]

/** The seti tools an agent gets at each Seti control level, with those of the mods that are on. */
export function toolsFor(level: SetiControlLevel): readonly SetiTool[] {
  switch (level) {
    case 'off':
      return EVERY_AGENT
    case 'self':
      return [...SELF_LEVEL, ...modActionTools(level)]
    case 'workers':
      return [...WORKERS_LEVEL, ...modActionTools(level)]
    case 'full':
      return [...FULL_LEVEL, ...modActionTools(level)]
  }
}

/** One agent's tools: its level's, and at Self a worker's message to the agent that started it. */
export function toolsForAgent(task: Pick<Task, 'seti_control' | 'delegated_by'>): readonly SetiTool[] {
  const tools = toolsFor(task.seti_control)
  return task.seti_control === 'self' && task.delegated_by !== null ? [...tools, MESSAGE_WORKER] : tools
}
