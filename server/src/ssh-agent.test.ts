import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { findBinary } from './binaries.js'
import { killSshAgents, SSH_AGENT_SOCKET, sshAgentSocket, stopSshAgent } from './ssh-agent.js'

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-ssh-agent-'))
const noKeys = async () => Promise.resolve([])

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const pidIn = (dir: string) => Number(fs.readFileSync(path.join(dir, 'agent.pid'), 'utf8'))

/** Whether a process runs, read from /proc so a zombie or an ended one reads as gone. */
function alive(pid: number): boolean {
  try {
    return !fs.readFileSync(`/proc/${String(pid)}/stat`, 'utf8').includes(') Z ')
  } catch {
    return false
  }
}

/** Whether an ssh-agent accepts connections on `socket` now. */
async function listens(socket: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.connect(socket)
    probe.once('connect', () => {
      probe.destroy()
      resolve(true)
    })
    probe.once('error', () => {
      resolve(false)
    })
  })
}

/** Starts an ssh-agent on `dir`'s socket the way an earlier server would have left it. */
async function leaveAgent(dir: string): Promise<{ pid: number; socket: string }> {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const socket = path.join(dir, SSH_AGENT_SOCKET)
  const left = spawn(findBinary('ssh-agent'), ['-D', '-a', socket], { stdio: 'ignore', detached: true })
  const pid = left.pid ?? 0
  fs.writeFileSync(path.join(dir, 'agent.pid'), String(pid))
  await vi.waitFor(async () => {
    expect(await listens(socket)).toBe(true)
  })
  return { pid, socket }
}

describe("an agent's ssh-agent", () => {
  it('runs once per agent and stops with it', async () => {
    const dir = path.join(scratch, 'once')
    const socket = await sshAgentSocket('once', dir, noKeys)
    const pid = pidIn(dir)
    expect(await sshAgentSocket('once', dir, noKeys)).toBe(socket)
    expect(pidIn(dir)).toBe(pid)
    await stopSshAgent('once')
    await vi.waitFor(() => {
      expect(alive(pid)).toBe(false)
    })
  })

  it('stops the one an earlier server left on the socket before starting its own', async () => {
    const dir = path.join(scratch, 'left')
    const left = await leaveAgent(dir)
    expect(await sshAgentSocket('left', dir, noKeys)).toBe(left.socket)
    expect(alive(left.pid)).toBe(false)
    expect(pidIn(dir)).not.toBe(left.pid)
    expect(await listens(left.socket)).toBe(true)
    await stopSshAgent('left')
  })

  it('keeps its socket when the one left behind is slow to exit', async () => {
    const dir = path.join(scratch, 'slow')
    const left = await leaveAgent(dir)
    process.kill(left.pid, 'SIGSTOP')
    await sshAgentSocket('slow', dir, noKeys)
    try {
      process.kill(left.pid, 'SIGCONT')
    } catch {
      // Already gone, as it should be.
    }
    await vi.waitFor(() => {
      expect(alive(left.pid)).toBe(false)
    })
    expect(await listens(left.socket)).toBe(true)
    await stopSshAgent('slow')
  })

  it('leaves alone a process the pid file names that is not its ssh-agent', async () => {
    const dir = path.join(scratch, 'reused')
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    fs.writeFileSync(path.join(dir, 'agent.pid'), String(process.pid))
    await sshAgentSocket('reused', dir, noKeys)
    expect(alive(process.pid)).toBe(true)
    await stopSshAgent('reused')
  })

  it('stops every running one as the server stops, and starts none after', async () => {
    const dir = path.join(scratch, 'shutdown')
    await sshAgentSocket('shutdown', dir, noKeys)
    const pid = pidIn(dir)
    killSshAgents()
    await vi.waitFor(() => {
      expect(alive(pid)).toBe(false)
    })
    await expect(sshAgentSocket('late', path.join(scratch, 'late'), noKeys)).rejects.toThrow(/stopping/)
  })
})
