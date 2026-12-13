import { isolationOf, type Task } from '@seti/shared'
import { tasks } from './db.js'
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
  add: (taskId: string, day: string, keys: readonly SocketKey[]) => Promise<void>
}

const defaultHost: SamplerHost = {
  proc: new Proc(),
  task: async (id) => tasks.get(id),
  sandboxOn: async () => (await sandboxPolicy.get()).enabled,
  proxyPort: (taskId) => readLoopback(taskId)?.port ?? null,
  add: socketDays.add,
}

/** The socket inodes the processes hold; a process that is gone or not ours adds none. */
export function socketInodes(proc: Proc, pids: readonly number[]): Set<string> {
  const inodes = new Set<string>()
  for (const pid of pids) {
    for (const target of proc.fdTargets(pid)) {
      const inode = SOCKET_LINK.exec(target)?.[1]
      if (inode !== undefined) {
        inodes.add(inode)
      }
    }
  }
  return inodes
}

/** Every agent's processes in one list per agent, however many trees it runs. */
function byAgent(trees: readonly AgentTree[]): Map<string, number[]> {
  const merged = new Map<string, number[]>()
  for (const tree of trees) {
    merged.set(tree.taskId, [...(merged.get(tree.taskId) ?? []), ...tree.pids])
  }
  return merged
}

/**
 * Samples the sockets of agents on Host network from the process trees the resource sampler
 * found: each agent's sandbox, by the processes below the one Seti started with its id. It reads
 * only the fd links of those processes and the kernel's socket tables of their network
 * namespace, never a packet, and stores one sample per day for each protocol, class and port.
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
    for (const taskId of open) {
      const pids = agents.get(taskId) ?? []
      const inodes = socketInodes(this.host.proc, pids)
      const first = pids[0]
      if (inodes.size === 0 || first === undefined) {
        continue
      }
      const sockets = this.tablesOf(first, tables)
      const keys = socketKeys(sockets, { inodes, proxyPort: this.host.proxyPort(taskId) })
      await this.host.add(taskId, day, keys)
    }
  }

  /** The socket tables of the process's network namespace, read once per sample. */
  private tablesOf(pid: number, read: Map<string, TableSocket[]>): TableSocket[] {
    const { proc } = this.host
    const namespace = proc.link(pid, 'ns', 'net') ?? `pid:${String(pid)}`
    const known = read.get(namespace)
    if (known !== undefined) {
      return known
    }
    const sockets = SOCKET_TABLES.flatMap(({ file, proto }) =>
      parseSocketTable(proc.read(String(pid), 'net', file) ?? '', proto),
    )
    read.set(namespace, sockets)
    return sockets
  }
}

export const socketSampler = new SocketSampler()
