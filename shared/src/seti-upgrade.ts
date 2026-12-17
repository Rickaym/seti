import { z } from 'zod'
import type { SetiRelease } from './changelog.js'

/** The steps of a release upgrade as `seti upgrade` reports them, in order. */
export const UPGRADE_STAGES = ['downloading', 'installing', 'backing_up', 'restarting', 'checking'] as const
export type UpgradeStage = (typeof UPGRADE_STAGES)[number]

/**
 * How the download was checked, as install.sh says: against its build attestation, by its
 * checksum alone (gh could not check the attestation), or by an earlier attempt that unpacked it.
 */
export type UpgradeVerification = 'attestation' | 'checksum' | 'earlier'

/** Running, or how it ended; lost is a unit that stopped without saying how it ended. */
export type UpgradeOutcome = 'running' | 'succeeded' | 'failed' | 'lost'

/** The upgrade Update in About started last, as the restarted Seti reads it back. */
export interface SetiUpgradeRun {
  id: string
  from: string
  to: string
  started_at: string
  /** The last step it reached; null before the first. */
  stage: UpgradeStage | null
  /** How the download was checked; null before it was. */
  verification: UpgradeVerification | null
  outcome: UpgradeOutcome
  /** The release that runs once it ended; null while it runs. */
  running: string | null
  ended_at: string | null
  /** The last lines of its output when it failed, secrets redacted; empty otherwise. */
  log_tail: string[]
}

/** Whether Update can run here, what it would install, and the last upgrade it started. */
export interface SetiUpgradeStatus {
  /** Why Seti cannot upgrade itself here, so About shows the command instead; null when it can. */
  unavailable: string | null
  /** The release the last update check found newer than the running one; null when none. */
  release: SetiRelease | null
  /** Agents in the middle of a turn, which the restart cuts off. */
  running_turns: number
  run: SetiUpgradeRun | null
}

/** Update in About: the release the user read and confirmed, which must be the one Seti checked. */
export const setiUpgradeInput = z.object({ version: z.string().regex(/^\d+\.\d+\.\d+$/) }).strict()
export type SetiUpgradeInput = z.infer<typeof setiUpgradeInput>
