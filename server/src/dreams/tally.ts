import type { DreamReport, RuntimeEvent } from '@seti/shared'
import type { DreamSupport, SessionMessage } from '../runtimes/adapter.js'
import { isRunning, watchTurnStarts } from '../session-mirror.js'
import type { DreamEnd } from '../store/dreams.js'
import { denialKind } from './gate.js'

/** What a dream did while it ran, counted from its reports and its gate. */
export class Tally {
  steps = 0
  denials = 0
  cost = 0
  finished = false
  report: DreamReport | null = null
  end: { state: DreamEnd['state']; reason: string | null } | null = null

  /** Keeps the first way the dream ended; a later one does not replace it. */
  ended(state: DreamEnd['state'], reason: string | null): void {
    this.end ??= { state, reason }
  }

  /** Refused calls by kind, never with their arguments. */
  readonly deniedBy: Record<string, number> = {}

  denied(refusal: string | null): void {
    if (refusal !== null) {
      this.denials += 1
      const kind = denialKind(refusal)
      this.deniedBy[kind] = (this.deniedBy[kind] ?? 0) + 1
    }
  }

  reported(report: DreamReport): void {
    this.report = report
  }

  /** Takes one message: its events, and the dream's cost so far where the runtime reports it. */
  take(message: SessionMessage, reportedCost: DreamSupport['reportedCost']): void {
    message.events.forEach((event) => {
      this.count(event)
    })
    this.cost = reportedCost(message.raw) ?? this.cost
  }

  /** Whether the dream spent past its budget while its runtime let it go on. */
  overBudget(budgetUsd: number): boolean {
    return this.end === null && !this.finished && this.cost > budgetUsd
  }

  private count(event: RuntimeEvent): void {
    if (event.type === 'tool.started' && event.thread === '') {
      this.steps += 1
    } else if (event.type === 'turn.ended') {
      this.finished = true
      this.cost = event.costUsd ?? this.cost
      if (event.ending === 'budget_limit') {
        this.ended('stopped', 'It reached its budget.')
      } else if (event.ending === 'turn_limit') {
        this.ended('stopped', 'It reached its step limit.')
      } else if (event.status === 'error') {
        this.ended('failed', event.error ?? event.result)
      }
    }
  }
}

/** Hears every turn of the agent that starts from the dream's start on, however short. */
export class TurnWatch {
  private started: boolean
  private cut: (() => void) | null = null
  readonly end: () => void

  constructor(taskId: string) {
    this.started = isRunning(taskId)
    this.end = watchTurnStarts(taskId, () => {
      this.started = true
      this.cut?.()
    })
  }

  /** Calls `cut` now if a turn started already, else when one starts, until disarmed. */
  arm(cut: () => void): void {
    this.cut = cut
    if (this.started) {
      cut()
    }
  }

  disarm(): void {
    this.cut = null
  }
}
