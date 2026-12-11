import { isRuntimeRow, rowEvents, type WireRow } from '@seti/shared'
import { isQuestionCall } from '@/lib/question-calls'
import { isAgentTool } from '@/lib/subtasks'

/** What an agent message shows at one end: its words, a tool line, or a card such as a subagent. */
export type Flow = 'prose' | 'tool' | 'card'

/** What a message starts and ends with, which sets how close the Calm chat draws its neighbours. */
export interface FlowEdges {
  starts: Flow
  ends: Flow
}

/** The ends of an agent message; null for any other row, which keeps the room between turns. */
export function flowEdges(row: WireRow): FlowEdges | null {
  if (!isRuntimeRow(row)) {
    return null
  }
  const flows = rowEvents(row).flatMap((event): Flow[] => {
    if (event.type === 'message') {
      return event.role === 'agent' && event.text.trim() !== '' ? ['prose'] : []
    }
    if (event.type !== 'tool.started') {
      return []
    }
    return isQuestionCall(event.call) || isAgentTool(event.call) ? ['card'] : ['tool']
  })
  const [starts] = flows
  const ends = flows.at(-1)
  return starts === undefined || ends === undefined ? null : { starts, ends }
}
