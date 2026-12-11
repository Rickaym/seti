import type { SubtaskBrief } from '@seti/shared'

/** The subtasks that changed since a stream last sent the list, and the ids of those that went. */
export interface SubtaskChanges {
  changed: SubtaskBrief[]
  removed: string[]
}

/** Each published list's briefs as JSON by id, worked out once for every stream that sends it. */
const encoded = new WeakMap<readonly SubtaskBrief[], ReadonlyMap<string, string>>()

function jsonById(subtasks: readonly SubtaskBrief[]): ReadonlyMap<string, string> {
  let byId = encoded.get(subtasks)
  if (byId === undefined) {
    byId = new Map(subtasks.map((subtask) => [subtask.tool_use_id, JSON.stringify(subtask)]))
    encoded.set(subtasks, byId)
  }
  return byId
}

/**
 * What one stream sent of a task's subtasks. The stream sends the whole list once and after that
 * only what changed, so a long list costs a few hundred bytes per change instead of all of it.
 */
export class SentSubtasks {
  private sent: ReadonlyMap<string, string> = new Map()

  /** Records the whole list as sent. */
  sendAll(subtasks: readonly SubtaskBrief[]): void {
    this.sent = jsonById(subtasks)
  }

  /** The changes from what was sent to this list, recorded as sent; null when nothing changed. */
  changes(subtasks: readonly SubtaskBrief[]): SubtaskChanges | null {
    const next = jsonById(subtasks)
    const changed = subtasks.filter((subtask) => this.sent.get(subtask.tool_use_id) !== next.get(subtask.tool_use_id))
    const removed = [...this.sent.keys()].filter((id) => !next.has(id))
    this.sent = next
    return changed.length === 0 && removed.length === 0 ? null : { changed, removed }
  }
}
