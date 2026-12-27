import type { Service } from './case.js'

/** Claude Code's own tools; a new one stops every run until someone reads what it reaches. */
const BUILT_IN = new Set(
  (
    'Task Agent Bash BashOutput KillShell Glob Grep Read Edit Write NotebookEdit WebFetch WebSearch Skill ToolSearch ' +
    'TaskCreate TaskGet TaskList TaskOutput TaskStop TaskUpdate TodoWrite Workflow Monitor ScheduleWakeup SendMessage ' +
    'ListAgents ReportFindings EnterPlanMode ExitPlanMode EnterWorktree ExitWorktree LSP CronCreate CronDelete CronList ' +
    'PushNotification RemoteTrigger DesignSync ListMcpResourcesTool ReadMcpResourceTool StructuredOutput'
  ).split(' '),
)

const BUILT_IN_AGENTS = new Set([
  'claude',
  'claude-code-guide',
  'Explore',
  'general-purpose',
  'Plan',
  'statusline-setup',
])

/** The skills Claude Code ships with; evals/home adds its own by folder name. */
const BUILT_IN_SKILLS = new Set(
  (
    'dataviz update-config keybindings-help code-review simplify fewer-permission-prompts loop schedule claude-api ' +
    'workflow-authoring run plugin-authoring init security-review verify debug batch review ' +
    'deep-research design design-sync doctor run-skill-generator claude-approvals'
  ).split(' '),
)

/** What a Claude Code session reports about itself as it starts. */
export interface SessionInit {
  model: string
  tools: string[]
  mcp_servers: { name: string; status: string }[]
  agents?: string[]
  skills?: string[]
  plugins?: { name: string; path: string; source?: string }[]
  memory_paths?: Record<string, string>
}

export interface Expected {
  root: string
  model: string
  services: readonly Service[]
  skills: readonly string[]
  agents: readonly string[]
}

const serverOf = (tool: string) => /^mcp__(.+?)__/.exec(tool)?.[1] ?? null

/** The case's own servers that did not start, without which its result means nothing. */
export const missing = (init: SessionInit, services: readonly Service[]): string[] =>
  services
    .map(({ name }) => name)
    .filter((name) => !init.mcp_servers.some((server) => server.name === name && server.status === 'connected'))

/** Everything in a session's init that neither Seti, Claude Code nor the case put there. */
export function strangers(init: SessionInit, expected: Expected): string[] {
  const servers = new Set(['seti', ...expected.services.map((service) => service.name)])
  const skills = new Set([...BUILT_IN_SKILLS, ...expected.skills])
  const agents = new Set([...BUILT_IN_AGENTS, ...expected.agents])
  const known = (tool: string) => {
    const server = serverOf(tool)
    return server === null ? BUILT_IN.has(tool) : servers.has(server)
  }
  return [
    ...init.tools.filter((tool) => !known(tool)).map((tool) => `tool ${tool}`),
    ...init.mcp_servers.filter(({ name }) => !servers.has(name)).map(({ name }) => `MCP server ${name}`),
    ...(init.agents ?? []).filter((name) => !agents.has(name)).map((name) => `subagent ${name}`),
    ...(init.skills ?? []).filter((name) => !skills.has(name)).map((name) => `skill ${name}`),
    ...(init.plugins ?? []).filter((plugin) => plugin.path !== 'builtin').map((plugin) => `plugin ${plugin.name}`),
    ...Object.values(init.memory_paths ?? {})
      .filter((dir) => !dir.startsWith(`${expected.root}/`))
      .map((dir) => `memory folder ${dir}`),
    ...(init.model === expected.model ? [] : [`model ${init.model}`]),
  ]
}
