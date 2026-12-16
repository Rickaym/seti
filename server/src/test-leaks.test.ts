import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FILE_MARKER, RUN_MARKER, failOnLeaks, leakedProcesses, reapLeaks, runTag } from './test-leaks.js'

const groups: number[] = []

/** Starts a loop the way the leaking test did: its shell exits and leaves the loop to init. */
function orphanLoop(run: string, file: string): void {
  const loop = 'while [ $SECONDS -lt 60 ]; do sleep 0.3; done'
  const env = { ...process.env, [RUN_MARKER]: run, [FILE_MARKER]: file }
  const shell = spawn('/bin/bash', ['-c', `bash -c '${loop}' & exit 0`], { env, stdio: 'ignore', detached: true })
  groups.push(shell.pid ?? 0)
}

/** The process has exited: no such pid, or only its zombie is left, which holds no files. */
function exited(pid: number): boolean {
  try {
    process.kill(pid, 0)
    const stat = fs.readFileSync(`/proc/${String(pid)}/stat`, 'utf8')
    return stat.slice(stat.lastIndexOf(')') + 2).startsWith('Z')
  } catch {
    return true
  }
}

/** Stops one process by its pid and waits until it has exited. */
async function stopped(pid: number): Promise<void> {
  process.kill(pid, 'SIGTERM')
  await vi.waitFor(() => {
    expect(exited(pid)).toBe(true)
  })
}

afterEach(() => {
  for (const group of groups.splice(0)) {
    try {
      process.kill(-group, 'SIGKILL')
    } catch {
      // The group already ended.
    }
  }
})

describe('the leaked process guard', () => {
  it('finds an orphaned loop of its run, names its test file, kills it and fails the run', async () => {
    const run = randomUUID()
    const other = randomUUID()
    orphanLoop(run, 'src/leaky.test.ts')
    orphanLoop(other, 'src/other.test.ts')
    const loop = await vi.waitFor(() => {
      const [found] = leakedProcesses(run)
      expect(found?.command).toBe('bash -c while [ $SECONDS -lt 60 ]; do sleep 0.3; done')
      return found
    })
    expect(loop?.file).toBe('src/leaky.test.ts')

    const reaped = await reapLeaks(run, 0)
    expect(reaped.map((leak) => leak.pid)).toContain(loop?.pid)
    expect(() => {
      failOnLeaks(reaped)
    }).toThrow(/outlived the tests that started them[^]*src\/leaky\.test\.ts: pid \d+/)
    await vi.waitFor(() => {
      expect(leakedProcesses(run)).toEqual([])
    })
    expect(leakedProcesses(other).map((leak) => leak.file)).toContain('src/other.test.ts')
  })

  it("finds an ssh-agent left on a socket in its run's temp folder, though its environment is closed", async () => {
    const run = randomUUID()
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `seti-test-${runTag(run)}-`))
    const socket = path.join(dir, 'agent.sock')
    const shell = spawn('/bin/bash', ['-c', `ssh-agent -D -a '${socket}' & exit 0`], {
      stdio: 'ignore',
      detached: true,
    })
    groups.push(shell.pid ?? 0)
    let agent: number | undefined
    try {
      const leaks = await vi.waitFor(() => {
        const found = leakedProcesses(run)
        expect(found.map((leak) => leak.command)).toEqual([`ssh-agent -D -a ${socket}`])
        return found
      })
      agent = leaks[0]?.pid
      expect(leakedProcesses(randomUUID())).toEqual([])
    } finally {
      if (agent !== undefined) {
        await stopped(agent)
      }
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('passes a run that left nothing behind', async () => {
    const reaped = await reapLeaks(randomUUID(), 0)
    expect(reaped).toEqual([])
    expect(() => {
      failOnLeaks(reaped)
    }).not.toThrow()
  })
})
