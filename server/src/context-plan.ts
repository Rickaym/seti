import fs from 'node:fs'
import path from 'node:path'
import { windowTokens, type ContextBudget, type ContextPart, type Task } from '@seti/shared'
import { z } from 'zod'
import { CLAUDE_HOME } from './config.js'
import { estimateTokens, fitSeti, largestFirst, roomNote, SETI_SHARE, type SetiFit } from './context-budget.js'
import { tasks } from './db.js'
import { knownServers, taskMcpServers } from './mcp-selection.js'
import { endpointOf } from './model-endpoints.js'
import { CODEX_OWN_TOKENS } from './runtimes/codex/realise.js'
import { contextSections } from './session-options.js'
import type { SetiTool } from './seti-tools/tool.js'

/** An MCP tool's schema in tokens, on average, as the servers in use describe theirs. */
const MCP_TOOL_TOKENS = 400

/** The files a runtime reads as the user's instructions, in the order it prefers them. */
const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md']

/** Seti's tools of an agent at its level, and the lean set a small model window keeps. */
type ToolSets = (task: Task) => Promise<{ full: readonly SetiTool[]; lean: readonly SetiTool[] }>

const registered: { sets: ToolSets | null } = { sets: null }

const toolSets: ToolSets = async (task) => (await registered.sets?.(task)) ?? { full: [], lean: [] }

/** Names the seti tool server's sets, which Seti's part of a request counts. */
export function registerSetiToolSets(sets: ToolSets): void {
  registered.sets = sets
}

/** The window the user gave the agent's model, in tokens; null for a built-in provider's model. */
async function declaredWindow(task: Pick<Task, 'runtime' | 'requested_model'>): Promise<number | null> {
  const endpoint = await endpointOf(task)
  return endpoint === null ? null : windowTokens(endpoint.context_k)
}

const toolTokens = (tools: readonly SetiTool[]) =>
  estimateTokens(
    JSON.stringify(
      tools.map((entry) => ({
        name: entry.name,
        description: entry.description,
        input: z.toJSONSchema(z.object(entry.input), { io: 'input', unrepresentable: 'any' }),
      })),
    ),
  )

/** What Seti sends the agent itself: all of it, or on a declared window what fits its share. */
async function setiPlan(task: Task): Promise<SetiFit> {
  const [window, sections] = await Promise.all([declaredWindow(task), contextSections(task.id)])
  if (window === null) {
    const texts = sections.flatMap((section) => (section.text === null ? [] : [section.text]))
    return { leanTools: false, texts, tokens: 0 }
  }
  const { full, lean } = await toolSets(task)
  return fitSeti(window, { full: toolTokens(full), lean: toolTokens(lean) }, sections)
}

/** Whether the agent keeps the lean tool set; only a declared window can leave no room for all. */
export const keepsLeanTools = async (task: Task): Promise<boolean> =>
  (await declaredWindow(task)) !== null && (await setiPlan(task)).leanTools

/** Seti's instructions for the task's agent, fitted to its model's window when it declares one. */
export async function systemAppend(taskId: string): Promise<string> {
  const task = await tasks.get(taskId)
  return task === undefined ? '' : (await setiPlan(task)).texts.join('\n\n')
}

const fileTokens = (file: string) => {
  const stat = fs.statSync(file, { throwIfNoEntry: false })
  return stat?.isFile() === true ? Math.ceil(stat.size / 4) : 0
}

/** The user's instructions the runtime reads: the global file and the agent's folder's own. */
function instructionTokens(cwd: string | null): number {
  const own =
    cwd === null ? 0 : (INSTRUCTION_FILES.map((name) => fileTokens(path.join(cwd, name))).find((n) => n > 0) ?? 0)
  return fileTokens(path.join(CLAUDE_HOME, 'CLAUDE.md')) + own
}

const instructionPart = (cwd: string | null): ContextPart => ({
  owner: 'user',
  label: 'Your instructions',
  tokens: instructionTokens(cwd),
})

/** The MCP servers the task loads, each by its tools, from what is probed already. */
async function serverParts(taskId: string): Promise<ContextPart[]> {
  const tools = new Map(knownServers().map((server) => [server.name, server.tools.length]))
  return (await taskMcpServers(taskId, false))
    .filter((server) => server.enabled && (tools.get(server.name) ?? 0) > 0)
    .map((server) => {
      const count = tools.get(server.name) ?? 0
      return { owner: 'user', label: `The ${String(count)} tools of ${server.name}`, tokens: count * MCP_TOOL_TOKENS }
    })
}

/** The parts of the task's first request to its model, largest first, with a note if too large. */
export async function contextBudget(task: Task): Promise<ContextBudget> {
  const [window, plan, servers] = await Promise.all([declaredWindow(task), setiPlan(task), serverParts(task.id)])
  const sets = await toolSets(task)
  const tools = plan.leanTools ? sets.lean : sets.full
  const parts: ContextPart[] = [
    ...(window === null ? [] : [{ owner: 'runtime' as const, label: "The runtime's own", tokens: CODEX_OWN_TOKENS }]),
    { owner: 'seti', label: "Seti's instructions", tokens: estimateTokens(plan.texts.join('\n\n')) },
    { owner: 'seti', label: `Seti's ${String(tools.length)} tools`, tokens: toolTokens(tools) },
    instructionPart(task.cwd),
    ...servers,
  ]
  return { window, parts: largestFirst(parts), note: window === null ? null : roomNote(window, parts) }
}

/** The line a new agent on the endpoint's model shows when the user's instructions leave no room. */
export function startNote(contextK: number): string | null {
  const window = windowTokens(contextK)
  return roomNote(
    window,
    [
      { owner: 'runtime', label: "The runtime's own", tokens: CODEX_OWN_TOKENS },
      { owner: 'seti', label: "Seti's part", tokens: Math.floor(window * SETI_SHARE) },
      instructionPart(null),
    ],
    true,
  )
}
