import path from 'node:path'
import { isRecord, type Task } from '@seti/shared'
import { agentPaths } from './agent-paths.js'
import { engineDirs, engineTarget, stopEngine } from './containers/engine.js'
import { engineCall } from './docker-engine.js'
import { errorText } from './error-text.js'
import { launchPlan } from './launch-plan.js'
import { sandboxFrom } from './launcher.js'
import { engineRecords, type EngineRead, type EngineRecord } from './root-move-docker-records.js'
import { engineDataOf, shown, type DockerPlan } from './root-move-docker.js'
import { check, quote, skipped, type VerifyCheck } from './root-move-verify-sandbox.js'
import { stopTaskSandbox } from './task-sandbox.js'

/** What the agent's engine listed once started on its moved storage, or why it could not. */
type EngineSeen = { ids: string[]; running: string[] } | { problem: string }

/** Starts the agent's engine as its next sandbox would, lists its containers and stops it again. */
export type EngineProbe = (task: Task) => Promise<EngineSeen>

const LIST_MS = 20_000

const idOf = (container: Record<string, unknown>) => (typeof container.Id === 'string' ? container.Id : '')

async function listed(socket: string): Promise<EngineSeen> {
  const answer = await engineCall(socket, 'GET', '/containers/json?all=1', LIST_MS)
  if (answer.status !== 200 || !Array.isArray(answer.body)) {
    return { problem: `the engine answered ${String(answer.status)} to a list of its containers` }
  }
  const all = answer.body.filter(isRecord)
  return { ids: all.map(idOf), running: all.filter((each) => each.State === 'running').map(idOf) }
}

/**
 * Starts the agent's engine through the sandbox its next turn gets, starting no turn, lists every
 * container through the engine's socket, then stops the engine and the sandbox's helpers; storage
 * stays. An engine that already runs is listed and left running.
 */
export const probeEngine: EngineProbe = async (task) => {
  const dirs = engineDirs(agentPaths(task))
  const socket = path.join(dirs.tmp, 'docker.sock')
  if (engineTarget(task.id) !== null) {
    return listed(socket).catch((e: unknown) => ({ problem: errorText(e) }))
  }
  const plan = await launchPlan(task)
  if ((plan.sandbox?.docker ?? null) === null) {
    return { problem: 'its next turn gets no Docker engine on this host' }
  }
  try {
    await sandboxFrom(task, plan)
    if (engineTarget(task.id) === null) {
      return { problem: `the engine did not start; its log is ${path.join(dirs.tmp, 'engine.log')}` }
    }
    return await listed(socket)
  } catch (e) {
    return { problem: errorText(e) }
  } finally {
    await stopEngine(task.id)
    await stopTaskSandbox(task.id)
  }
}

const named = (records: readonly Pick<EngineRecord, 'name'>[]) => records.map((each) => shown(each.name)).join(', ')

/** The records the move carried, read where the agent's next engine reads them. */
function recordsCheck(task: Task, docker: DockerPlan, now: EngineRead | string): VerifyCheck {
  const data = engineDataOf(task)
  const name = `the Docker engine's records at ${data}`
  if (typeof now === 'string') {
    return check(name, now)
  }
  if (data !== docker.data.to) {
    return check(name, `the move put them at ${docker.data.to}`)
  }
  if (now.unreadable > 0) {
    return skipped(name, `Seti cannot read ${String(now.unreadable)} entries; the engine's own listing is the proof`)
  }
  const found = new Set(now.records.map((each) => `${each.kind} ${each.id}`))
  const lost = docker.items.filter((item) => !found.has(`${item.kind} ${item.id}`))
  return check(name, lost.length === 0 ? null : `missing: ${named(lost)}`)
}

/** The engine starts on the moved storage and lists every container, none of them started. */
async function engineCheck(task: Task, docker: DockerPlan, now: EngineRecord[], probe: EngineProbe) {
  const name = 'its Docker engine starts on the moved storage and lists its containers'
  const starting = now.filter((each) => each.restarts !== null)
  if (starting.length > 0 && engineTarget(task.id) === null) {
    return check(name, `not started: it would start ${named(starting)} by their restart policy; verify starts none`)
  }
  const seen = await probe(task)
  if ('problem' in seen) {
    return check(name, seen.problem)
  }
  const listedName = `${name}: ${String(seen.ids.length)} listed`
  const ids = new Set(seen.ids)
  const lost = docker.items.filter((item) => item.kind === 'container' && !ids.has(item.id))
  if (lost.length > 0) {
    return check(listedName, `it does not list ${named(lost)}`)
  }
  const ranBefore = new Set(now.filter((each) => each.running).map((each) => each.id))
  const ran = seen.running.filter((id) => !ranBefore.has(id))
  const shownRan = ran.map((id) => shown(now.find((each) => each.id === id)?.name ?? id.slice(0, 12))).join(', ')
  return check(listedName, ran.length === 0 ? null : `containers run after its start: ${shownRan}`)
}

/**
 * The checks of a moved agent's own Docker engine: its records at the storage its next engine
 * reads, and in the sandbox that the engine starts on it and lists every container, unless that
 * would start one. None without Docker; an agent outside the sandbox has no engine to start.
 */
export async function dockerChecks(
  task: Task,
  docker: DockerPlan | null | undefined,
  probe: EngineProbe,
  sandboxed: boolean,
): Promise<VerifyCheck[]> {
  if (docker === null || docker === undefined) {
    return []
  }
  let now: EngineRead | string
  try {
    now = await engineRecords(engineDataOf(task), task.root ?? '')
  } catch (e) {
    now = errorText(e)
  }
  const records = recordsCheck(task, docker, now)
  if (typeof now === 'string') {
    return [records]
  }
  if (!sandboxed) {
    return [records, check('its Docker engine: none starts outside the sandbox', null)]
  }
  return [records, await engineCheck(task, docker, now.records, probe)]
}

/**
 * The tests, run in the agent's sandbox, which shows its engine the same paths, that each path a
 * container or volume binds and the move touched is the file or folder it was before the move:
 * the same device and inode, through the links at the old paths.
 */
export function bindTests(docker: DockerPlan | null | undefined): [string, string][] {
  return (docker?.items ?? []).flatMap((item) =>
    item.binds.flatMap((bind): [string, string][] => {
      if (bind.probe === null || bind.recreate !== null) {
        return []
      }
      const name = `${item.kind} ${shown(item.name)} (${item.id.slice(0, 12)}) binds ${shown(bind.source)} as before`
      return [[name, `[ "$(stat -L -c %d:%i -- ${quote(bind.probe.path)})" = ${quote(bind.probe.id)} ]`]]
    }),
  )
}
