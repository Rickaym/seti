import fs from 'node:fs'
import path from 'node:path'
import { agentPathsOnDisk } from './agent-paths.js'
import { askInTime } from './ask-in-time.js'
import { findBinary } from './binaries.js'
import type { SshPlan } from './launch-plan.js'
import { PROXY_PORT } from './sandbox-bridge.js'
import { prepareSandboxSsh } from './sandbox-ssh-files.js'
import { reloadSshAgents, sshAgentSocket, stopSshAgent } from './ssh-agent.js'
import { MASTER_HOSTS } from './ssh-master.js'
import { openSshMasters, reloadSshMasters, stopSshMasters } from './ssh-masters.js'
import { finishSshRefresh } from './ssh-refresh.js'

/** The id of the ssh-agent a task's masters use for key jump hosts, which no sandbox mounts. */
const mastersAgent = (taskId: string) => `${taskId}/masters`

/**
 * Starts the agent's ssh agent, which asks for the keys of its usable hosts on every load, and
 * the masters of its password hosts, which ask for their passwords each time they start.
 */
async function start(taskId: string): Promise<void> {
  const paths = agentPathsOnDisk(taskId)
  const keys = async () => (await askInTime(taskId, 'ssh.keys', {})).keys
  await sshAgentSocket(taskId, paths.sshAgent, keys)
  const hosts = path.join(paths.sshMaster, MASTER_HOSTS)
  const masters = fs.existsSync(hosts) && fs.readFileSync(hosts, 'utf8').trim() !== ''
  await (masters ? sshAgentSocket(mastersAgent(taskId), paths.sshJumps, keys) : stopSshAgent(mastersAgent(taskId)))
  const dirs = { files: paths.ssh, master: paths.sshMaster, mux: paths.sshMux, agent: paths.sshJumps, run: paths.run }
  openSshMasters(taskId, dirs, {
    load: async () => (await askInTime(taskId, 'ssh.passwords', {})).passwords,
    refused: async (refusal) => {
      await askInTime(taskId, 'ssh.refused', refusal)
    },
  })
}

/** The node owns both the socket and the directories mounted into live sandboxes. */
interface LiveSsh {
  home: string
  rendered?: string
}
const homes = new Map<string, LiveSsh>()
const queues = new Map<string, Promise<void>>()

async function serial(id: string, work: () => Promise<void>): Promise<void> {
  const previous = queues.get(id) ?? Promise.resolve()
  const next = previous
    .catch(() => undefined)
    .then(work)
    .finally(() => {
      if (queues.get(id) === next) {
        queues.delete(id)
      }
    })
  queues.set(id, next)
  return next
}

async function stop(id: string) {
  await stopSshAgent(id)
  await stopSshAgent(mastersAgent(id))
  await stopSshMasters(id)
}

async function refresh(id: string, live: LiveSsh) {
  const reply = await askInTime(id, 'access.reach', { sshFiles: true })
  // Older control planes only supply first hops. Leave the launch files intact.
  if (reply.sshPlan === undefined) {
    await start(id)
    return
  }
  const plan = reply.sshPlan as SshPlan | null
  const rendered = JSON.stringify(plan)
  if (rendered === live.rendered) {
    return
  }
  const paths = agentPathsOnDisk(id)
  prepareSandboxSsh({
    taskDir: paths.state,
    home: live.home,
    proxy: { socat: findBinary('socat'), port: PROXY_PORT },
    plan: plan ?? { hosts: [], publicKeys: {}, knownHosts: '' },
  })
  await (plan === null ? stop(id) : start(id))
  homes.set(id, { home: live.home, rendered })
}

/** A host-network sandbox gets no SSH mounts. Old callers already rendered their own files. */
export async function openTaskSsh(id: string, home?: string | null) {
  return serial(id, async () => {
    if (home === undefined) {
      return start(id)
    }
    if (home === null) {
      homes.delete(id)
      return stop(id)
    }
    const live = { home }
    homes.set(id, live)
    await refresh(id, live)
  })
}

export async function closeTaskSsh(id: string) {
  return serial(id, async () => {
    homes.delete(id)
    await stop(id)
  })
}

export async function reloadTaskSsh() {
  reloadSshMasters()
  await finishSshRefresh(
    () => [reloadSshAgents()],
    () =>
      Array.from(homes.keys(), async (id) =>
        serial(id, async () => {
          const live = homes.get(id)
          if (live !== undefined) {
            await refresh(id, live)
          }
        }),
      ),
  )
}
