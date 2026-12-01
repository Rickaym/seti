import type { Question, ToolCall } from '@seti/shared'

/** The name of Seti's own question tool, as every runtime calls it on the seti MCP server. */
const SETI_QUESTION_TOOL = 'ask_question'
const SETI_PREFIX = `${SETI_QUESTION_TOOL}:`

/** A call that asked the user questions: a runtime's own question tool or Seti's ask_question. */
export const isQuestionCall = (call: Pick<ToolCall, 'kind' | 'mcp'>) =>
  call.kind === 'question' || (call.kind === 'mcp' && call.mcp?.tool === SETI_QUESTION_TOOL)

const samePrompts = (group: readonly Question[], prompts: readonly string[]) =>
  group.length === prompts.length && group.every((question, index) => question.prompt === prompts[index])

/**
 * The questions one transcript call asked, in their order: those recorded with the call's id, or
 * with Seti's ask_question id that carries it. A runtime that sends no id is matched by the
 * questions' text, when exactly one ask_question group asked the same.
 */
export function callQuestions(all: readonly Question[], callId: string, prompts: readonly string[]): Question[] {
  const sorted = all.toSorted((a, b) => a.position - b.position)
  const linked = sorted.filter(
    (question) => question.tool_use_id === callId || question.tool_use_id === SETI_PREFIX + callId,
  )
  if (linked.length > 0) {
    return linked
  }
  const groups = new Map<string, Question[]>()
  for (const question of sorted.filter((each) => each.tool_use_id.startsWith(SETI_PREFIX))) {
    groups.set(question.group_id, [...(groups.get(question.group_id) ?? []), question])
  }
  const matched = [...groups.values()].filter((group) => samePrompts(group, prompts))
  return matched.length === 1 ? (matched[0] ?? []) : []
}
