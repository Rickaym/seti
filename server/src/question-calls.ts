import type { Question } from '@seti/shared'
import { NODE_SPLIT } from './config.js'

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

/**
 * Whether a call waits on the question's answer. A secret's and an MCP server's question never
 * outlive their call; any other waits while a call here or on the node holds its group.
 */
export const callWaitsOn = (question: Pick<Question, 'group_id' | 'kind' | 'server'>): boolean =>
  question.kind === 'secret' ||
  question.server !== null ||
  waited.has(question.group_id) ||
  nodeAsks === null ||
  nodeAsks.has(question.group_id)
