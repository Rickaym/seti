import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FILE_MARKER, RUN_MARKER, failOnLeaks, leakedProcesses, reapLeaks } from './test-leaks.js'

const groups: number[] = []

/** Starts a loop the way the leaking test did: its shell exits and leaves the loop to init. */
function orphanLoop(run: string, file: string): void {
  const loop = 'while [ $SECONDS -lt 60 ]; do sleep 0.3; done'
  const env = { ...process.env, [RUN_MARKER]: run, [FILE_MARKER]: file }
  const shell = spawn('/bin/bash', ['-c', `bash -c '${loop}' & exit 0`], { env, stdio: 'ignore', detached: true })
  groups.push(shell.pid ?? 0)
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

  it('passes a run that left nothing behind', async () => {
    const reaped = await reapLeaks(randomUUID(), 0)
    expect(reaped).toEqual([])
    expect(() => {
      failOnLeaks(reaped)
    }).not.toThrow()
  })
})
