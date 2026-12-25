import { isRecord, oneLine } from '@seti/shared'
import { questions } from './store/questions.js'

/** How far back a question call and the subagent's own start are looked for. */
const CALL_ROWS = 200
const START_ROWS = 2000
const NAME_CHARS = 60

interface ToolUse {
  id: string
  input: unknown
  parent: string | null
}

/** The tool calls of one of Claude Code's assistant messages, with the subagent call it ran under. */
function toolUses(payload: string): ToolUse[] {
  let row: unknown
  try {
    row = JSON.parse(payload)
  } catch {
    return []
  }
  if (!isRecord(row) || row.type !== 'assistant' || !isRecord(row.message) || !Array.isArray(row.message.content)) {
    return []
  }
  const parent = typeof row.parent_tool_use_id === 'string' ? row.parent_tool_use_id : null
  return row.message.content.flatMap((block: unknown) =>
    isRecord(block) && block.type === 'tool_use' && typeof block.id === 'string'
      ? [{ id: block.id, input: block.input, parent }]
      : [],
  )
}

async function findCall(taskId: string, callId: string, rows: number): Promise<ToolUse | undefined> {
  for (const payload of await questions.rowsNaming(taskId, callId, rows)) {
    const found = toolUses(payload).find((use) => use.id === callId)
    if (found !== undefined) {
      return found
    }
  }
  return undefined
}

/**
 * The subagent call a question call ran under, as Claude Code's transcript names it, or null for
 * the agent itself. Codex and Gemini CLI name no subagent for a tool call, so theirs read as the
 * agent's own.
 */
export async function subagentOfCall(taskId: string, callId: string): Promise<string | null> {
  return (await findCall(taskId, callId, CALL_ROWS))?.parent ?? null
}

/** A subagent's name as its start described it, or null when Seti cannot find its start. */
async function subagentName(taskId: string, subagentId: string): Promise<string | null> {
  const input = (await findCall(taskId, subagentId, START_ROWS))?.input
  const said = isRecord(input) ? (input.description ?? input.subagent_type) : undefined
  return typeof said === 'string' && said.trim() !== '' ? oneLine(said).slice(0, NAME_CHARS) : null
}

/** Who asked, as the agent that started the subagent reads it. */
export async function askedByLine(taskId: string, subagentId: string | null): Promise<string | null> {
  if (subagentId === null) {
    return null
  }
  const name = await subagentName(taskId, subagentId)
  return name === null ? 'your subagent' : `your subagent "${name}"`
}
