import type { StorageSchedule, StorageScheduleChange, Task } from '@seti/shared'
import { audit } from './audit.js'
import { now, tasks } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { errorText } from './error-text.js'
import { HttpError } from './http.js'
import { cleanAgent, cleanRefusal } from './storage-clean.js'
import { nightlyCleanOff, storageSettings } from './store/storage.js'
import { workspaceRows } from './store/workspaces.js'
import { runNightlyClean } from './sweeps/night.js'

const DAY_MS = 24 * 60 * 60 * 1000
const SWEEP_MS = 60 * 60 * 1000
const SWEEP_DELAY_MS = 5 * 60 * 1000

/** Changes the automatic clean as the user, audited; the EA, agents and mods are refused. */
export async function updateStorageSchedule(input: StorageScheduleChange): Promise<StorageSchedule> {
  refuseDelegates('change the automatic clean')
  const current = await storageSettings.get()
  const next = {
    enabled: input.enabled ?? current.enabled,
    idle_days: input.idle_days ?? current.idle_days,
    nightly: input.nightly ?? current.nightly,
  }
  await storageSettings.set(next)
  const idle = next.enabled ? `on, for agents idle ${String(next.idle_days)}+ days` : 'off'
  const nightly = next.nightly ? 'on' : 'off'
  const summary =
    input.nightly !== undefined && input.nightly !== current.nightly
      ? `Turned the nightly clean of finished clones, /tmp, caches and rebuildable folders ${nightly}`
      : `Turned the automatic clean of rebuildable folders ${idle}`
  await audit.record({
    actor: 'user',
    kind: 'system.storage_schedule_changed',
    subject_type: 'system',
    summary,
    detail: { enabled: next.enabled, idle_days: next.idle_days, nightly: next.nightly },
  })
  return storageSettings.get()
}

/**
 * Puts one agent in or out of the nightly clean as the user, audited. Putting it back in lets the
 * timer remove its folders again, so the EA, agents and mods are refused.
 */
export async function setAgentNightlyClean(task: Pick<Task, 'id' | 'title'>, on: boolean): Promise<void> {
  refuseDelegates('change which agents the nightly clean covers')
  await nightlyCleanOff.setTask(task.id, on)
  await audit.record({
    actor: 'user',
    kind: 'system.storage_opt_changed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `${on ? 'Put' : 'Left'} ${task.title} ${on ? 'back into' : 'out of'} the nightly clean`,
    detail: { on },
  })
}

/** Puts a workspace's agents in or out of the nightly clean together, as the user, audited. */
export async function setWorkspaceNightlyClean(workspaceId: string, on: boolean): Promise<void> {
  refuseDelegates('change which agents the nightly clean covers')
  const workspace = await workspaceRows.get(workspaceId)
  if (workspace === undefined) {
    throw new HttpError(404, 'No such workspace')
  }
  await nightlyCleanOff.setWorkspace(workspace.id, on)
  await audit.record({
    actor: 'user',
    kind: 'system.storage_opt_changed',
    subject_type: 'workspace',
    subject_id: workspace.id,
    summary: `${on ? 'Put' : 'Left'} the ${workspace.name} workspace ${on ? 'back into' : 'out of'} the nightly clean`,
    detail: { on },
  })
}

/** An agent the schedule cleans: archived, or idle past the cutoff, and never one that runs. */
export const dueForClean = (task: Task, cutoff: string): boolean =>
  cleanRefusal(task) === null && (task.archived_at !== null || task.updated_at < cutoff)

/** Cleans the rebuildable folders of every agent due, as the system, and records what it freed. */
export async function sweepIdleClean(at = Date.now()): Promise<number> {
  const schedule = await storageSettings.get()
  if (!schedule.enabled) {
    return 0
  }
  const cutoff = new Date(at - schedule.idle_days * DAY_MS).toISOString()
  let freed = 0
  for (const task of (await tasks.listAll()).filter((candidate) => dueForClean(candidate, cutoff))) {
    const reason = task.archived_at === null ? `idle ${String(schedule.idle_days)}+ days` : 'archived'
    try {
      freed += (await cleanAgent(task, { actor: 'system', reason: `automatic clean, ${reason}` })).freed_bytes
    } catch (e) {
      process.stderr.write(`storage: could not clean ${task.id}: ${errorText(e)}\n`)
    }
  }
  await storageSettings.ran(now(), freed)
  return freed
}

let sweeping: Promise<number> | null = null

/** Every hour: the clean of idle agents, then tonight's run of the nightly clean in its window. */
export function startStorageSchedule(): void {
  const run = () => {
    sweeping ??= sweepIdleClean()
      .catch((e: unknown) => {
        process.stderr.write(`storage: automatic clean failed: ${errorText(e)}\n`)
        return 0
      })
      .then(async (freed) => {
        await runNightlyClean()
        return freed
      })
      .finally(() => {
        sweeping = null
      })
  }
  setTimeout(run, SWEEP_DELAY_MS).unref()
  setInterval(run, SWEEP_MS).unref()
}
