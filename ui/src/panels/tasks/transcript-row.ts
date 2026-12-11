import type { SubtaskBrief, TurnEdits, WireRow } from '@seti/shared'
import type { BackgroundStatus, ShellDelivery, ToolResultRef } from '@/lib/transcript'
import { sameEdits } from '@/panels/tasks/turn-edits'

type LinkedResults = readonly (ToolResultRef | undefined)[]
export type LinkedSubtasks = readonly (SubtaskBrief | undefined)[]
export type LinkedBackground = readonly (BackgroundStatus | undefined)[]

/** What one transcript row renders from: the row and what the rows around it say about it. */
export interface RowProps {
  taskId: string
  row: WireRow
  /** Left out: a repeated session start, or the failure the notice under the transcript shows. */
  hidden: boolean
  /** Results of this row's tool calls, in call order. */
  results: LinkedResults
  /** Subtasks this row's Agent calls started, in call order. */
  subtasks: LinkedSubtasks
  /** Background processes this row's calls started, in call order. */
  background: LinkedBackground
  /** Show subagent messages, which the task's own transcript leaves to subtask cards. */
  subagentRows: boolean
  /** Results in this row whose calls are not loaded. */
  orphans: readonly ToolResultRef[]
  running: boolean
  /** An update the agent has not read yet. */
  queued: boolean
  /** Whether this shell run goes to the agent with the next message. */
  shell: ShellDelivery | undefined
  /** A result of a turn that a later message interrupted. */
  interrupted: boolean
  /** Spoken on a call rather than typed. */
  voice: boolean
  /** The reply of the turn this result row ends. */
  reply: string | undefined
  /** What the turn this result row ends edited. */
  edits: TurnEdits | undefined
}

const sameItems = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((item, index) => item === b[index])

/** Whether a row's props are the same, so its memoized view skips the render. */
export const sameRow = (a: RowProps, b: RowProps) =>
  a.row === b.row &&
  a.taskId === b.taskId &&
  a.hidden === b.hidden &&
  a.running === b.running &&
  a.queued === b.queued &&
  a.shell === b.shell &&
  a.interrupted === b.interrupted &&
  a.voice === b.voice &&
  a.reply === b.reply &&
  sameEdits(a.edits, b.edits) &&
  a.subagentRows === b.subagentRows &&
  sameItems(a.results, b.results) &&
  sameItems(a.subtasks, b.subtasks) &&
  sameItems(a.background, b.background) &&
  sameItems(a.orphans, b.orphans)
