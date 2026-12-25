import type { Question } from '@seti/shared'
import { NODE_SPLIT } from './config.js'

/** What Seti puts before the runtime's call id on the questions of an ask_question call. */
export const ASK_ID_PREFIX = 'ask_question:'

/** Question groups whose answers a call in this process waits on now. */
const waited = new Set<string>()

/** Groups a separate node's calls still wait on since this start; null until the node says. */
let nodeAsks: ReadonlySet<string> | null = NODE_SPLIT ? null : new Set()

export const questionCalls = {
  wait: (groupId: string): void => {
    waited.add(groupId)
  },
  end: (groupId: string): void => {
    waited.delete(groupId)
  },
  /** The asks a separate node still waits on, as it says when it takes this control plane. */
  nodeWaits: (asked: ReadonlySet<string>): void => {
    nodeAsks = asked
  },
}

type CallKeys = Pick<Question, 'group_id' | 'kind' | 'server' | 'tool_use_id'>

/**
 * Whether the question is an agent's ask_question: its call returned at once, no call ever
 * waits on it, and its answers reach the agent as Seti's update. Its group id is not marked.
 */
export const isAsyncAsk = (question: Pick<Question, 'kind' | 'server' | 'tool_use_id'>): boolean =>
  question.kind !== 'secret' && question.server === null && question.tool_use_id.startsWith(ASK_ID_PREFIX)

/**
 * Whether a call waits on the question's answer. A secret's and an MCP server's question never
 * outlive their call; an ask_question never has one; any other waits while a call here or on the
 * node holds its group.
 */
export const callWaitsOn = (question: CallKeys): boolean =>
  question.kind === 'secret' ||
  question.server !== null ||
  (!isAsyncAsk(question) && (waited.has(question.group_id) || nodeAsks === null || nodeAsks.has(question.group_id)))
