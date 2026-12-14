import { CONVERSATION_RELATED, type ConversationHit } from '@seti/shared'
import type { ConversationSearch } from './useConversationSearch'

export const MORE_HITS = 'conversation:more'

export const hitValue = (hit: ConversationHit, related = false) =>
  `${related ? 'related' : 'message'}:${String(hit.message_id)}`

/** Hits by agent, agents in the order of their best hit. */
export function groupByAgent(hits: readonly ConversationHit[]): ConversationHit[][] {
  const groups = new Map<string, ConversationHit[]>()
  for (const hit of hits) {
    groups.set(hit.task_id, [...(groups.get(hit.task_id) ?? []), hit])
  }
  return [...groups.values()]
}

/** Related messages the exact hits do not hold, best first, as many as the palette shows. */
export function relatedShown(hits: readonly ConversationHit[], related: readonly ConversationHit[]): ConversationHit[] {
  const exact = new Set(hits.map((hit) => hit.message_id))
  return related.filter((hit) => !exact.has(hit.message_id)).slice(0, CONVERSATION_RELATED)
}

/** The rows' values in the order they show, so the palette keeps a row selected. */
export function conversationValues(search: ConversationSearch): string[] {
  return [
    ...groupByAgent(search.hits).flatMap((group) => group.map((hit) => hitValue(hit))),
    ...(search.hasMore ? [MORE_HITS] : []),
    ...search.related.map((hit) => hitValue(hit, true)),
  ]
}

/** The query with its last word, typed in part, completed as the hit spells it. */
export function completedQuery(query: string, hit: ConversationHit): string {
  const words = query.split(' ')
  const last = words.at(-1) ?? ''
  const lower = last.toLowerCase()
  const match = hit.matches.find(([start, end]) => hit.snippet.slice(start, end).toLowerCase() === lower)
  if (match === undefined) {
    return query
  }
  const rest = /^[\p{L}\p{N}_]*/u.exec(hit.snippet.slice(match[1]))?.[0] ?? ''
  return [...words.slice(0, -1), `${last}${rest}`].join(' ')
}
