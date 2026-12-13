import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { agentPathsOnDisk } from './agent-paths.js'
import { LOOPBACK_USER } from './egress-loopback.js'

/** Where an unsandboxed agent's proxy listens on loopback, and the token its URL carries. */
export interface LoopbackAt {
  port: number
  token: string
}

/** The proxy URL a process sends through the listener with: the token as Basic credentials. */
export const loopbackUrl = (at: LoopbackAt) => `http://${LOOPBACK_USER}:${at.token}@127.0.0.1:${String(at.port)}`

const loopbackAt = z.object({ port: z.int().min(1).max(65535), token: z.string().regex(/^[0-9a-f]{32}$/) })

/** The agent's state folder for its proxy; the node and the control plane both read it. */
const runDir = (taskId: string) => agentPathsOnDisk(taskId).run

const loopbackFile = (taskId: string) => path.join(runDir(taskId), 'loopback.json')

/** Where the agent's proxy listens on loopback as the process that runs it wrote; null when not. */
export function readLoopback(taskId: string): LoopbackAt | null {
  try {
    const parsed = loopbackAt.safeParse(JSON.parse(fs.readFileSync(loopbackFile(taskId), 'utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** Records the listener owner-only, replacing the file whole so a reader never sees half of it. */
export function writeLoopback(taskId: string, at: LoopbackAt): void {
  fs.mkdirSync(runDir(taskId), { recursive: true, mode: 0o700 })
  const temporary = `${loopbackFile(taskId)}.${String(process.pid)}`
  fs.writeFileSync(temporary, JSON.stringify(at), { mode: 0o600 })
  fs.renameSync(temporary, loopbackFile(taskId))
}

export function forgetLoopback(taskId: string): void {
  fs.rmSync(loopbackFile(taskId), { force: true })
}
