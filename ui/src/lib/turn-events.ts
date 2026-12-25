import {
  listedStatus,
  failed,
  turnAttention,
  type AgentNotifyKind,
  type NotificationSettings,
  type TaskListEntry,
} from '@seti/shared'

export interface TurnEvent {
  task: TaskListEntry
  kind: AgentNotifyKind
}

/** A task list as this page last saw it: each agent's last status change, and when it looked. */
export interface Seen {
  changed: ReadonlyMap<string, string>
  at: number
}

/** An agent new to the list counts when it was created after the last look, give or take clocks. */
const CLOCK_SLACK_MS = 60_000

function changedSince(task: TaskListEntry, previous: Seen, since: number): boolean {
  const updated = Date.parse(task.updated_at)
  if (updated <= since) {
    return false
  }
  const before = previous.changed.get(task.id)
  return before === undefined
    ? Date.parse(task.created_at) > previous.at - CLOCK_SLACK_MS
    : updated > Date.parse(before)
}

const kindOf = (task: TaskListEntry): AgentNotifyKind | null =>
  turnAttention(task.status, listedStatus(task), task.turn_origin)

/**
 * Agents whose status changed since the previous list into a needs-you state, or into a finished
 * turn the user started or took part in.
 * Only status changes move updated_at, so a turn that started and ended between two polls counts,
 * as does an agent started and finished between them. The first list only sets the baseline.
 */
export function turnEvents(
  previous: Seen | null,
  tasks: readonly TaskListEntry[],
  since: string,
  now: number = Date.now(),
): { events: TurnEvent[]; seen: Seen } {
  const seen: Seen = { changed: new Map(tasks.map((task) => [task.id, task.updated_at])), at: now }
  if (previous === null) {
    return { events: [], seen }
  }
  const after = Date.parse(since)
  const events = tasks.flatMap((task) => {
    const kind = changedSince(task, previous, after) ? kindOf(task) : null
    return kind === null ? [] : [{ task, kind }]
  })
  return { events, seen }
}

export interface Wanted {
  settings: NotificationSettings
  /** Agents the page shows now. */
  shown: ReadonlySet<string>
  /** Agents the EA reports on. */
  eaTasks?: ReadonlySet<string>
  /** Whether this device is notified about agents in the workspace; left out, about all. */
  hears?: (workspaceId: string) => boolean
}

/**
 * The events to raise on this page: not muted, not on screen, in a workspace this device hears
 * about, and not about an agent the EA reports on, whose inbox item is its one surface.
 * Finished and failures have separate preferences. Pending decisions always get through.
 */
export function wantedEvents(events: readonly TurnEvent[], { settings, shown, eaTasks, hears }: Wanted): TurnEvent[] {
  return events.filter(
    (event) =>
      !event.task.notifications_muted &&
      !shown.has(event.task.id) &&
      eaTasks?.has(event.task.id) !== true &&
      hears?.(event.task.workspace_id) !== false &&
      (event.kind === 'finished'
        ? settings.finished === 'notify'
        : settings.failures !== false || !failed(listedStatus(event.task))),
  )
}
