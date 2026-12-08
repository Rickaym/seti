import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { capProperties, SCOPE_INSTANCE, scopeHost, type ScopePlan } from '../memory-scope.js'
import { cpuProperties } from '../scope-cpu.js'

const run = promisify(execFile)

/** Processes one agent's engine, its containers and the agent's own scopes may hold together. */
const TASKS_MAX = 4096

/** The systemd slice that holds the agent's caps for its scopes and its engine together. */
export const agentSliceUnit = (taskId: string) =>
  `seti_${SCOPE_INSTANCE}_docker_${taskId.replace(/[^A-Za-z0-9]/g, '_')}.slice`

/** Sets the agent's caps on its slice before any scope starts in it, so one cap covers them all. */
export async function startSliceUnit(scope: ScopePlan): Promise<void> {
  const properties = [
    ...capProperties(scope.cap),
    ...(scope.host.cpu ? cpuProperties(scope.cpu) : []),
    `TasksMax=${String(TASKS_MAX)}`,
  ]
  const env = { PATH: process.env.PATH ?? '', XDG_RUNTIME_DIR: scope.host.runtimeDir }
  const args = ['--user', 'set-property', '--runtime', agentSliceUnit(scope.taskId), ...properties]
  await run(scope.host.systemctl, args, { env })
}

/**
 * Drops the slice's caps once the engine is gone, and the slice itself once nothing runs in it;
 * scopes still in it keep their own caps.
 */
export async function endSliceUnit(taskId: string): Promise<void> {
  const host = await scopeHost()
  if (host === null) {
    return
  }
  const env = { PATH: process.env.PATH ?? '', XDG_RUNTIME_DIR: host.runtimeDir }
  const unit = agentSliceUnit(taskId)
  await run(host.systemctl, ['--user', 'revert', unit], { env }).catch(() => undefined)
  const shown = await run(host.systemctl, ['--user', 'show', '-p', 'TasksCurrent', '--value', unit], { env }).catch(
    () => null,
  )
  if (shown?.stdout.trim() === '0') {
    await run(host.systemctl, ['--user', 'stop', unit], { env }).catch(() => undefined)
  }
}
