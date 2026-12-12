import { z } from 'zod'

/**
 * What the launch canary found: every agent's sandbox it tried started its runtime, one did not,
 * the host has no sandbox to start, or no agent could be tried.
 */
export type CanaryState = 'passed' | 'failed' | 'unavailable' | 'skipped'

/** What ran the canary: Seti's own start, an upgrade, a root move or `seti doctor`. */
export const CANARY_TRIGGERS = ['start', 'upgrade', 'move', 'doctor'] as const
export type CanaryTrigger = (typeof CANARY_TRIGGERS)[number]

/** One launch: the agent whose sandbox started its runtime with `--version`, and why it failed. */
export interface CanaryLaunch {
  task_id: string
  title: string
  runtime: string
  /** Null when the runtime started. */
  problem: string | null
}

/** The latest launch canary: its outcome, when and why it ran, and each launch it made. */
export interface LaunchCanary {
  state: CanaryState
  trigger: CanaryTrigger
  at: string
  /** Why it failed, or why nothing was started; null when it passed. */
  reason: string | null
  launches: CanaryLaunch[]
  /** The outcome as one line a person reads, from `canaryLine`. */
  line: string
}

/** The most agents one request names, as many as `seti roots move-all` moves in one run. */
const CANARY_TASKS_MAX = 200

/** A run of the canary, with the agents it must start besides one of each sandbox shape. */
export const canaryRunInput = z.object({
  trigger: z.enum(CANARY_TRIGGERS),
  task_ids: z
    .array(z.string().regex(/^[A-Za-z0-9-]{1,64}$/))
    .max(CANARY_TASKS_MAX)
    .default([]),
})

const WHEN: Record<CanaryTrigger, string> = {
  start: 'when Seti started',
  upgrade: 'after the upgrade',
  move: 'after the root move',
  doctor: 'for seti doctor',
}

const sandboxes = (count: number) => (count === 1 ? "1 agent's sandbox" : `${String(count)} agents' sandboxes`)

/** The canary as one line a person reads: its outcome, when it ran and the reason. */
export function canaryLine(canary: Omit<LaunchCanary, 'line'>): string {
  const when = WHEN[canary.trigger]
  switch (canary.state) {
    case 'passed':
      return `Launch check passed ${when}: ${sandboxes(canary.launches.length)} started the runtime.`
    case 'failed':
      return `Launch check failed ${when}: ${canary.reason ?? 'an agent could not start'}.`
    case 'unavailable':
      return `Sandbox unavailable ${when}: ${canary.reason ?? 'no sandbox here'}.`
    case 'skipped':
      return `Launch check skipped ${when}: ${canary.reason ?? 'no agent to start'}.`
  }
}
