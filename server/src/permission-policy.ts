import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'
import {
  permissionRuleText,
  setiOnlyRule,
  SHARED_TOOL_SERVER,
  type BuiltInRule,
  type ClaudeBehavior,
  type PermissionRule,
} from '@seti/shared'
import { HELD_MERGE } from './policy/held-merge.js'
import { SHELL_STARTUP } from './sandbox-codex.js'

/** Tools that only read or plan, which every agent uses without asking; secrets stay denied. */
const ALWAYS_ALLOWED = [
  'Read',
  'Glob',
  'Grep',
  'LS',
  'WebSearch',
  'TodoWrite',
  'Skill',
  'ListMcpResourcesTool',
  'ReadMcpResourceTool',
  'mcp__seti',
]

/**
 * GitHub reads an agent outside the sandbox runs without asking. Nothing broader: the version
 * control CLI, rg, cat and their kind take flags that write files or run programs, such as
 * --output and --pre, which a prefix rule lets through, and Claude Code already runs their safe
 * forms without asking.
 */
export const GH_READS = [
  'gh pr view',
  'gh pr list',
  'gh pr diff',
  'gh pr checks',
  'gh run list',
  'gh run view',
  'gh issue view',
  'gh issue list',
]

/** Tools the sandbox contains on any network: its mounts bound edits and the proxy WebFetch. */
const SANDBOXED_TOOLS = ['Edit', 'Write', 'NotebookEdit', 'WebFetch']

/**
 * Tools only a sandbox on its own network contains, since a command there reaches nothing but its
 * proxy. A shared tool is a script that runs like a Bash command. On Host network they ask.
 */
const CLOSED_TOOLS = ['Bash', `mcp__${SHARED_TOOL_SERVER}`]

/** Killing processes by name hits other agents' and the user's processes too. */
const KILL_COMMANDS = ['pkill', 'killall']

/**
 * Files whose settings, hooks or startup code run outside the sandbox, as `Edit` rule paths:
 * Claude Code's, a repo's git hooks, the user's git config and the home's shell
 * startup files, read before every command. An agent outside it asks to edit them with a file
 * tool; one in its own repository, such as a dotfiles checkout's `.bashrc`, it edits as any file.
 */
const RUNS_UNSANDBOXED = [
  ...[
    '**/.claude/settings.json',
    '**/.claude/settings.local.json',
    '**/.claude/hooks/**',
    '**/.mcp.json',
    '**/.git/hooks/**',
  ].map((entry) => `//${entry}`),
  '~/.gitconfig',
  ...SHELL_STARTUP.map((name) => `~/${name}`),
]

/** What the Bash guard refuses for every agent, in the words the settings page shows. */
export const GUARDS = [
  "rm -r outside the agent's own directories (in a sandbox, also its home and /tmp), or on a path a variable or command makes",
  'Killing processes by name with pkill or killall',
  "Writing under ~/.ssh, ~/.aws, ~/.config or Seti's credentials, with a shell command or a file tool",
  "xargs rm, a forced clean of untracked files, and --output to a path outside the agent's directories",
  'Outside the sandbox: find -exec or -delete, rg --pre, gh --web, and setting BROWSER',
]

/** Built-in rules: read-only tools for all, the sandbox's tools inside it, and the kill denials. */
export function builtInRules(): BuiltInRule[] {
  const rule = (behavior: ClaudeBehavior, text: string, applies: BuiltInRule['applies']) => ({
    behavior,
    rule: text,
    applies,
  })
  return [
    ...ALWAYS_ALLOWED.map((tool) => rule('allow', tool, 'all')),
    ...SANDBOXED_TOOLS.map((tool) => rule('allow', tool, 'sandboxed')),
    ...CLOSED_TOOLS.map((tool) => rule('allow', tool, 'closed')),
    ...GH_READS.map((command) => rule('allow', `Bash(${command}:*)`, 'outside')),
    rule('allow', HELD_MERGE, 'held'),
    ...RUNS_UNSANDBOXED.map((entry) => ({ ...rule('ask', `Edit(${entry})`, 'unsandboxed'), lasting: true as const })),
    ...KILL_COMMANDS.map((command) => rule('deny', `Bash(${command}:*)`, 'all')),
  ]
}

const BUILT_IN_ASK = 'builtin:ask:'

/** Whether a rule, in rule syntax or as a built-in's ref, is a built-in Ask marked `lasting`. */
export function lastingAsk(rule: string | null): boolean {
  const text = rule?.startsWith(BUILT_IN_ASK) === true ? rule.slice(BUILT_IN_ASK.length) : rule
  return builtInRules().some((one) => one.lasting === true && one.rule === text)
}

/** The permissions settings Claude Code starts with, or takes mid-session when a rule changes. */
export type PermissionSettings = Record<ClaudeBehavior, string[]>

/** Where an agent runs, which decides the built-in rules it gets. */
export interface RuleWhere {
  sandboxed: boolean
  /** Sandboxed on this machine's network (Host network). */
  hostNetwork?: boolean
  /** Whether the GitHub write hold sees the agent's merges (`held`). */
  mergeHold?: boolean
}

interface RuleSources extends RuleWhere {
  builtIn: readonly BuiltInRule[]
  /** Global rules, then the agent's own. */
  stored: readonly Pick<PermissionRule, 'behavior' | 'rule'>[]
  /** Deny rules Seti keeps whatever the user adds, such as for credentials. */
  fixedDeny: readonly string[]
}

/** Whether a built-in rule applies to an agent, by its sandbox, its network and the write hold. */
export function appliesTo(
  rule: BuiltInRule,
  { sandboxed, hostNetwork = false, mergeHold = false }: RuleWhere,
): boolean {
  switch (rule.applies) {
    case 'all':
      return true
    case 'sandboxed':
      return sandboxed
    case 'unsandboxed':
      return !sandboxed
    case 'closed':
      return sandboxed && !hostNetwork
    case 'outside':
      return !sandboxed || hostNetwork
    case 'held':
      return mergeHold
  }
}

/**
 * Every rule an agent runs with, by behavior, each once. A review rule goes to the runtime as an
 * ask rule too: Claude Code's auto mode hands a call an ask rule names to Seti, never to its
 * classifier, so the classifier cannot turn down a call before Seti holds it for review.
 */
export function composeRules(sources: RuleSources): PermissionSettings {
  const stored = sources.stored.filter((rule) => !setiOnlyRule(rule.rule))
  const builtIn = sources.builtIn.filter((rule) => appliesTo(rule, sources))
  const rules = [...builtIn, ...stored]
  const of = (...behaviors: PermissionRule['behavior'][]) => [
    ...new Set(rules.filter((rule) => behaviors.includes(rule.behavior)).map((rule) => rule.rule)),
  ]
  return { allow: of('allow'), ask: of('ask', 'review'), deny: [...new Set([...of('deny'), ...sources.fixedDeny])] }
}

const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

const validRule = (text: string) => permissionRuleText.safeParse(text).success

const ruleText = (rule: { toolName: string; ruleContent?: string }) =>
  rule.ruleContent === undefined || rule.ruleContent === '' ? rule.toolName : `${rule.toolName}(${rule.ruleContent})`

/** A directory in rule syntax, where absolute paths start with //. */
const dirRule = (tool: string, dir: string) => `${FILE_TOOLS.has(tool) ? 'Edit' : 'Read'}(/${dir}/**)`

/** The allow rules a suggestion Claude Code made would add, in Seti's rule syntax. */
function suggestedRules(tool: string, update: PermissionUpdate): string[] {
  if (update.type === 'addRules' && update.behavior === 'allow') {
    return update.rules.map(ruleText)
  }
  if (update.type === 'addDirectories') {
    return update.directories.map((dir) => dirRule(tool, dir))
  }
  return []
}

function hostOf(url: unknown): string | null {
  if (!isText(url)) {
    return null
  }
  try {
    return new URL(url).hostname
  } catch {
    return null
  }
}

/** A rule for just this call when Claude Code suggested none. */
function fallbackRule(tool: string, input: Record<string, unknown>): string | null {
  if (tool.startsWith('mcp__')) {
    return tool
  }
  if (tool === 'Bash' && isText(input.command) && !input.command.includes('\n')) {
    return `Bash(${input.command})`
  }
  const host = tool === 'WebFetch' ? hostOf(input.url) : null
  if (host !== null) {
    return `WebFetch(domain:${host})`
  }
  return FILE_TOOLS.has(tool) && isText(input.file_path) ? `Edit(/${input.file_path})` : null
}

/** Tools whose approval is a one-off, such as a plan, so Always allow never applies. */
const ONE_OFF = new Set(['ExitPlanMode', 'EnterPlanMode'])

/** The rules Always allow would add for a call: Claude Code's suggestions, else one for the call. */
export function alwaysRules(
  tool: string,
  input: Record<string, unknown>,
  options: { suggestions?: PermissionUpdate[]; suppressAlwaysAllowRule?: boolean },
): string[] {
  if (options.suppressAlwaysAllowRule === true || ONE_OFF.has(tool)) {
    return []
  }
  const suggested = (options.suggestions ?? []).flatMap((update) => suggestedRules(tool, update))
  const rules = suggested.length > 0 ? suggested : [fallbackRule(tool, input) ?? '']
  return [...new Set(rules.filter(validRule))]
}
