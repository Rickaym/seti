import { spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { InputQueue } from '../../input-queue.js'
import { codexSession } from './session.js'

describe('a broken Codex connection during initialization', () => {
  it.each([
    ['closed output', 'Codex closed its output'],
    ['read error', 'Cannot read'],
    ['write error', 'Cannot write'],
    ['unavailable input', 'Cannot write'],
  ])('fails without waiting for process exit on %s', async (failure, reason) => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
    const session = codexSession(
      {
        command: process.execPath,
        args: [],
        cwd: process.cwd(),
        env: {},
        model: 'test',
        instructions: '',
        resume: null,
        effort: null,
        signal: new AbortController().signal,
        spawn: () => child,
        decide: async () => Promise.reject(new Error('unexpected approval')),
      },
      new InputQueue(),
    )
    try {
      if (failure === 'unavailable input') {
        child.stdin.destroy()
      }
      const first = session.events[Symbol.asyncIterator]().next()
      if (failure === 'closed output') {
        child.stdout.push(null)
      } else if (failure === 'read error') {
        child.stdout.destroy(new Error('read failed'))
      } else if (failure === 'write error') {
        child.stdin.destroy(new Error('write failed'))
      }
      await expect(first).rejects.toThrow(reason)
      expect(child.exitCode).toBeNull()
    } finally {
      session.close()
    }
  })
})

/** An app-server whose subagent starts its turn before the call that spawned it is reported. */
const EARLY_CHILD = `
const say = (message) => process.stdout.write(JSON.stringify(message) + '\\n')
const turn = (id) => ({ id, items: [], status: 'inProgress' })
const spawn = { parent_thread_id: 'root', depth: 1, agent_path: '/root/research' }
const answers = {
  'initialize': () => ({}),
  'thread/start': () => ({ thread: { id: 'root' } }),
  'turn/start': () => ({ turn: turn('t1') }),
  'thread/read': ({ threadId }) => ({ thread: { id: threadId, source: { subAgent: { thread_spawn: spawn } } } }),
}
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (id !== undefined) say({ id, result: answers[method](params) })
  if (method === 'turn/start') say({ method: 'turn/started', params: { threadId: 'worker', turn: turn('c1') } })
})
`

it('names a subagent whose turn starts before the call that spawned it is reported', async () => {
  const child = spawn(process.execPath, ['-e', EARLY_CHILD])
  const inputs = new InputQueue()
  const session = codexSession(
    {
      command: process.execPath,
      args: [],
      cwd: process.cwd(),
      env: {},
      model: 'test',
      instructions: '',
      resume: null,
      effort: null,
      signal: new AbortController().signal,
      spawn: () => child,
      decide: async () => Promise.reject(new Error('unexpected approval')),
    },
    inputs,
  )
  try {
    inputs.push({ text: 'go', images: [] }, 'one')
    for await (const report of session.events) {
      const started =
        report.type === 'message' ? report.events.find((event) => event.type === 'job.started') : undefined
      if (started !== undefined) {
        expect(started).toMatchObject({ jobId: 'worker', label: 'research', thread: '', bySubagent: false })
        return
      }
    }
    expect.unreachable('the subagent was never reported')
  } finally {
    session.close()
  }
})
