import type { ConversationHit } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { completedQuery, conversationValues, groupByAgent, MORE_HITS, relatedShown } from './conversation-values'
import type { ConversationSearch } from './useConversationSearch'

const hit = (task: string, id: number, snippet = '', matches: [number, number][] = []): ConversationHit => ({
  task_id: task,
  task_title: task,
  task_color: null,
  workspace_id: 'w1',
  archived: false,
  message_id: id,
  at: '2026-12-01T00:00:00Z',
  role: 'agent',
  snippet,
  matches,
})

const search = (hits: ConversationHit[], related: ConversationHit[], hasMore: boolean): ConversationSearch => ({
  query: 'canary',
  hits,
  related,
  relatedMode: 'words',
  relatedOff: null,
  hasMore,
  searching: false,
  loadingMore: false,
  timedOut: false,
  error: null,
  more: () => undefined,
})

describe('conversation results', () => {
  it('group hits under their agents in the order of each agent best hit', () => {
    const groups = groupByAgent([hit('a', 9), hit('b', 8), hit('a', 7)])
    expect(groups.map((group) => group.map((entry) => entry.message_id))).toEqual([[9, 7], [8]])
  })

  it('list row values as they show: grouped hits, the more row, then related ones', () => {
    const values = conversationValues(search([hit('a', 9), hit('b', 8), hit('a', 7)], [hit('c', 3)], true))
    expect(values).toEqual(['message:9', 'message:7', 'message:8', MORE_HITS, 'related:3'])
  })

  it("complete the query's last word as the hit spells it, for find in the agent", () => {
    const snippet = 'The marigold rollout is planned for Friday.'
    const found = hit('a', 1, snippet, [
      [4, 12],
      [13, 17],
    ])
    expect(completedQuery('marigold roll', found)).toBe('marigold rollout')
    expect(completedQuery('marigold', found)).toBe('marigold')
    expect(completedQuery('tulip', found)).toBe('tulip')
  })
})

describe('related messages the palette shows', () => {
  it('leaves out messages among the exact hits and keeps the best eight', () => {
    const exact = [hit('a', 1), hit('b', 2)]
    const related = [hit('a', 1), ...Array.from({ length: 10 }, (_, index) => hit('c', 10 + index)), hit('b', 2)]
    expect(relatedShown(exact, related).map((found) => found.message_id)).toEqual([10, 11, 12, 13, 14, 15, 16, 17])
  })
})
