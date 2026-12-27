import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const TASK = 'task'

/** Runs a script against a control plane that fails what `failing` names, in its own process. */
function outcome(failing: readonly string[], script: string): unknown {
  const source = `
    import { serveNode } from './src/node-link.js'
    const failing = new Set(${JSON.stringify(failing)})
    const seen = []
    const take = (type, entry) => {
      seen.push(entry?.error === undefined ? type : type + ': ' + entry.error)
      if (failing.has(type)) throw new Error(type + ' failed')
    }
    serveNode({
      journal: async (task, entry) => { take(entry.type, entry) },
      answer: new Proxy({}, { get: (_, type) => async () => { take(type); return {} } }),
    })
    const { liveSessions, openWarmSession } = await import('./src/session-host.js')
    const settle = () => new Promise((resolve) => setTimeout(resolve, 500))
    ${script}
    await settle()
    process.stdout.write(JSON.stringify({ seen, open: liveSessions().length }))
    process.exit(0)
  `
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', source], {
    cwd: path.dirname(import.meta.dirname),
    env: { ...process.env, SETI_DATABASE_URL: 'postgresql:///none?host=/nonexistent' },
    encoding: 'utf8',
    timeout: 60_000,
  })
  expect(run.status, run.stderr).toBe(0)
  return JSON.parse(run.stdout)
}

describe('a session the control plane fails', () => {
  it('ends when the note of its error cannot be stored', () => {
    const { seen, open } = outcome(['note'], `await openWarmSession('${TASK}')`) as { seen: string[]; open: number }
    expect(open).toBe(0)
    expect(seen).toContainEqual(expect.stringMatching(/^note: .*ENOENT/))
    expect(seen).toContainEqual(expect.stringMatching(/^turn\.ended: .*ENOENT/))
    expect(seen.at(-1)).toBe('session.state')
  })

  it('ends when every step of its end fails', () => {
    const steps = ['note', 'session.closed', 'turn.ended', 'session.state']
    const { seen, open } = outcome(steps, `await openWarmSession('${TASK}')`) as { seen: string[]; open: number }
    expect(open).toBe(0)
    expect(seen.at(-1)).toBe('session.state')
  })

  it('ends as one that could not start when its opening is refused', () => {
    const { seen, open } = outcome(['session.opening'], `await openWarmSession('${TASK}')`) as {
      seen: string[]
      open: number
    }
    expect(open).toBe(0)
    expect(seen).toContainEqual(expect.stringMatching(/^turn\.ended: Couldn't start: session\.opening failed/))
  })

  it('opens the next one although the last ended in a rejection', () => {
    const { seen } = outcome(
      [],
      `await openWarmSession('${TASK}')
      liveSessions()[0][1].done = Promise.reject(new Error('lost'))
      await openWarmSession('${TASK}')`,
    ) as { seen: string[] }
    expect(seen.filter((type) => type === 'session.opening')).toHaveLength(2)
  })
})
