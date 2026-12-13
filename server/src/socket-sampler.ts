import { isolationOf, type Task } from '@seti/shared'
import { tasks } from './db.js'
import { ephemeralRange } from './ephemeral-ports.js'
import { errorText } from './error-text.js'
import { Proc } from './proc.js'
import { parseSocketTable, SOCKET_TABLES, socketKeys, type TableSocket } from './socket-table.js'
import { sandboxPolicy } from './store/sandbox.js'
import { socketDays, type SocketKey } from './store/socket-days.js'
import { readLoopback } from './task-loopback.js'
import type { AgentTree } from './work-claims.js'

/** How often an open agent's sockets are sampled (owner decision, S5). */
export const SOCKET_SAMPLE_MS = 30_000

const SOCKET_LINK = /^socket:\[(\d+)\]$/

/** What a sampler reads and where it writes, so tests can hand it fixtures. */
export interface SamplerHost {
  proc: Proc
  /** The task by id; undefined once it is gone. */
  task: (id: string) => Promise<Task | undefined>
  sandboxOn: () => Promise<boolean>
  proxyPort: (taskId: string) => number | null
  ephemeral: () => { low: number; high: number } | null
  add: (taskId: string, day: string, keys: readonly SocketKey[]) => Promise<void>
}

const defaultHost: SamplerHost = {
  proc: new Proc(),
  task: async (id) => tasks.get(id),
  sandboxOn: async () => (await sandboxPolicy.get()).enabled,
  proxyPort: (taskId) => readLoopback(taskId)?.port ?? null,
  ephemeral: () => ephemeralRange(),
  add: socketDays.add,
}

/** One process of an agent's tree, with the start time the walk saw, when it saw one. */
interface Member {
  pid: number
  start: number | undefined
}

/** Whether the pid still names the process the walk saw, not a newer one that took it over. */
const same = (proc: Proc, member: Member) =>
  member.start === undefined || proc.stat(member.pid)?.startTicks === member.start

/** The socket inodes the process holds; none when it is gone, not ours, or its pid was reused. */
function inodesOf(proc: Proc, member: Member): string[] {
  if (!same(proc, member)) {
    return []
  }
  const inodes = proc.fdTargets(member.pid).flatMap((target) => SOCKET_LINK.exec(target)?.[1] ?? [])
  return same(proc, member) ? inodes : []
}

/** The socket inodes the processes hold; a process that is gone or not ours adds none. */
export function socketInodes(proc: Proc, pids: readonly number[]): Set<string> {
  return new Set(pids.flatMap((pid) => inodesOf(proc, { pid, start: undefined })))
}

/** Every agent's processes in one list per agent, however many trees it runs. */
function byAgent(trees: readonly AgentTree[]): Map<string, Member[]> {
  const merged = new Map<string, Member[]>()
  for (const tree of trees) {
    const members = tree.pids.map((pid, i) => ({ pid, start: tree.starts?.[i] }))
    merged.set(tree.taskId, [...(merged.get(tree.taskId) ?? []), ...members])
  }
  return merged
}

/**
 * Samples the sockets of agents on Host network from the process trees the resource sampler
 * found: each agent's sandbox, by the processes below the one Seti started with its id. It reads
 * only the fd links of those processes and the kernel's socket tables of each network namespace
 * they are in, never a packet, and stores one sample per day for each protocol, class and port.
 */
export class SocketSampler {
  private last = Number.NEGATIVE_INFINITY
  private readonly host: SamplerHost

  constructor(host: SamplerHost = defaultHost) {
    this.host = host
  }

  /** Takes a sample when the last one is 30 seconds old; the resource sampler calls it each tick. */
  async note(trees: readonly AgentTree[], at = Date.now()): Promise<void> {
    if (at - this.last < SOCKET_SAMPLE_MS) {
      return
    }
    this.last = at
    try {
      await this.sample(trees, new Date(at).toISOString().slice(0, 10))
    } catch (e) {
      process.stderr.write(`socket sample failed: ${errorText(e)}\n`)
    }
  }

  private async openAgents(ids: readonly string[]): Promise<string[]> {
    if (ids.length === 0 || !(await this.host.sandboxOn())) {
      return []
    }
    const found = await Promise.all(ids.map(async (id) => this.host.task(id)))
    return found.flatMap((task) => (task !== undefined && isolationOf(task, true) === 'open' ? [task.id] : []))
  }

  async sample(trees: readonly AgentTree[], day: string): Promise<void> {
    const agents = byAgent(trees)
    const open = await this.openAgents([...agents.keys()])
    const tables = new Map<string, TableSocket[]>()
    const ephemeral = this.host.ephemeral()
    for (const taskId of open) {
      const sockets = this.agentSockets(agents.get(taskId) ?? [], tables)
      const keys = sockets.flatMap(({ inodes, table }) =>
        socketKeys(table, { inodes, proxyPort: this.host.proxyPort(taskId), ephemeral }),
      )
      const unique = new Map(keys.map((key) => [`${key.proto}:${key.class}:${String(key.port)}`, key]))
      await this.host.add(taskId, day, [...unique.values()])
    }
  }

  /** The agent's socket inodes per network namespace, with that namespace's tables. */
  private agentSockets(members: readonly Member[], read: Map<string, TableSocket[]>) {
    const { proc } = this.host
    const groups = new Map<string, { pid: number; inodes: Set<string> }>()
    for (const member of members) {
      const inodes = inodesOf(proc, member)
      const namespace = inodes.length === 0 ? null : proc.link(member.pid, 'ns', 'net')
      if (namespace !== null) {
        const group = groups.get(namespace) ?? { pid: member.pid, inodes: new Set<string>() }
        inodes.forEach((inode) => group.inodes.add(inode))
        groups.set(namespace, group)
      }
    }
    return [...groups].map(([namespace, { pid, inodes }]) => ({ inodes, table: this.tablesOf(namespace, pid, read) }))
  }

  /** The socket tables of one network namespace, read once per sample through a process in it. */
  private tablesOf(namespace: string, pid: number, read: Map<string, TableSocket[]>): TableSocket[] {
    const known = read.get(namespace)
    if (known !== undefined) {
      return known
    }
    const { proc } = this.host
    const sockets = SOCKET_TABLES.flatMap(({ file, proto }) =>
      parseSocketTable(proc.read(String(pid), 'net', file) ?? '', proto),
    )
    read.set(namespace, sockets)
    return sockets
  }
}

export const socketSampler = new SocketSampler()
