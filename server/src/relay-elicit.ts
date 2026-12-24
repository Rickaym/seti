import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { ElicitRequestSchema, type CallToolResult, type ElicitResult } from '@modelcontextprotocol/sdk/types.js'
import { answerElicitation } from './elicitation.js'

/** The sentences a host server's declined questions left for the agent, until its call ends. */
export interface RelayNotes {
  /** Where a call starting now begins reading notes. */
  since: () => number
  /** The result with the notes left since `from` beside it; each note goes with one call only. */
  beside: (result: CallToolResult, from: number) => CallToolResult
}

/**
 * Makes Seti's host relay a client that answers its server's questions: Seti answers or puts each
 * to the user, as for any runtime. While `declining` holds, as during Seti's own read, every
 * question is declined and never reaches the user. Call it before the client connects.
 */
export function answerServerQuestions(
  client: Client,
  taskId: string,
  server: string,
  declining: () => boolean,
): RelayNotes {
  let notes: { at: number; text: string }[] = []
  let count = 0
  client.registerCapabilities({ elicitation: { form: {}, url: {} } })
  client.setRequestHandler(ElicitRequestSchema, async ({ params }, { signal }): Promise<ElicitResult> => {
    if (declining()) {
      return { action: 'decline' }
    }
    const url = params.mode === 'url' ? { mode: 'url' as const, url: params.url } : { mode: 'form' as const }
    const schema = params.mode === 'url' ? null : params.requestedSchema
    const answer = await answerElicitation(taskId, { server, message: params.message, ...url, schema }, signal)
    if (answer.note !== undefined) {
      notes.push({ at: count, text: answer.note })
      count += 1
    }
    return answer.action === 'accept' ? { action: 'accept', content: answer.content ?? {} } : { action: answer.action }
  })
  return {
    since: () => count,
    beside: (result, from) => {
      const left = notes.filter((note) => note.at >= from)
      notes = notes.filter((note) => note.at < from)
      return left.length === 0
        ? result
        : { ...result, content: [...result.content, ...left.map(({ text }) => ({ type: 'text' as const, text }))] }
    },
  }
}
