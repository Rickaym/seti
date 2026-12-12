import type { Task } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { sql } from './db.js'
import { lastCanary, runLaunchCanary, type CanaryHost } from './launch-canary.js'
import type { SandboxRun } from './root-move-verify-sandbox.js'

const agent = (id: string, extra: Partial<Task> = {}) =>
  ({ id, title: `Agent ${id}`, runtime: 'claude', root: '/r', sandbox: true, ...extra }) as Task

const resolved = async <T>(value: T): Promise<T> => Promise.resolve(value)

const started: SandboxRun = async () => resolved({ code: 0, out: '', start: { program: '/bin/claude', problem: null } })

/** A host with these agents, each of its own shape unless named, where every launch starts. */
function host(agents: Task[], extra: Partial<CanaryHost> = {}): CanaryHost & { ran: string[] } {
  const ran: string[] = []
  const run = extra.run ?? started
  return {
    ran,
    unavailable: async () => resolved(null),
    agents: async () => resolved(agents),
    busy: async () => resolved(null),
    shape: async (task) => resolved(`${task.runtime} ${task.root ?? 'own'}`),
    ...extra,
    run: async (task, script) => {
      ran.push(task.id)
      return run(task, script)
    },
  }
}

const audited = async () =>
  (
    await sql<{ summary: string }[]>`SELECT summary FROM audit_event
      WHERE kind = 'system.launch_canary' ORDER BY id DESC LIMIT 1`
  ).at(0)?.summary

describe('the launch canary', () => {
  it('passes when one agent of each sandbox shape starts its runtime, and says so in health', async () => {
    const fake = host([agent('a1'), agent('a2'), agent('b1', { root: null }), agent('off', { sandbox: false })])
    const canary = await runLaunchCanary('upgrade', [], fake)
    expect(fake.ran).toEqual(['a1', 'b1'])
    expect(canary).toMatchObject({ state: 'passed', trigger: 'upgrade', reason: null })
    expect(canary.line).toBe("Launch check passed after the upgrade: 2 agents' sandboxes started the runtime.")
    expect(lastCanary()).toEqual(canary)
    expect(await audited()).toBe(canary.line)
  })

  it('fails with the plain reason when a sandbox cannot start the runtime', async () => {
    const problem = "exited 1: bwrap: Can't mkdir parents for /home/u/work: Permission denied"
    const fake = host([agent('a1'), agent('m1', { root: '/moved' })], {
      run: async (task) =>
        resolved({ code: 0, out: '', start: { program: '/bin/claude', problem: task.id === 'm1' ? problem : null } }),
    })
    const canary = await runLaunchCanary('move', ['m1'], fake)
    expect(canary.state).toBe('failed')
    expect(canary.reason).toBe(`"Agent m1": /bin/claude ${problem}`)
    expect(canary.line).toBe(`Launch check failed after the root move: "Agent m1": /bin/claude ${problem}.`)
    expect(canary.launches.map((each) => [each.task_id, each.problem === null])).toEqual([
      ['m1', false],
      ['a1', true],
    ])
  })

  it('fails when building the sandbox throws, and when the runtime is not installed', async () => {
    const thrown = await runLaunchCanary(
      'doctor',
      [],
      host([agent('a1')], {
        run: async () => Promise.reject(new Error('the sandbox state folder is not writable')),
      }),
    )
    expect(thrown.reason).toBe('"Agent a1": the sandbox state folder is not writable')
    const missing = await runLaunchCanary(
      'doctor',
      [],
      host([agent('c1', { runtime: 'codex' })], { run: async () => resolved({ code: 0, out: '', start: null }) }),
    )
    expect(missing.reason).toBe('"Agent c1": the codex program is not installed')
  })

  it('reports a host without a sandbox as unavailable, starting nothing', async () => {
    const fake = host([agent('a1')], { unavailable: async () => resolved('bubblewrap is not installed') })
    const canary = await runLaunchCanary('start', [], fake)
    expect(fake.ran).toEqual([])
    expect(canary).toMatchObject({ state: 'unavailable', reason: 'bubblewrap is not installed', launches: [] })
    expect(canary.line).toBe('Sandbox unavailable when Seti started: bubblewrap is not installed.')
  })

  it('skips busy agents, and with none idle starts nothing', async () => {
    const fake = host([agent('a1'), agent('a2')], {
      busy: async (task) => resolved(task.id === 'a1' ? 'it is running a turn' : null),
    })
    expect((await runLaunchCanary('start', [], fake)).launches.map((each) => each.task_id)).toEqual(['a2'])
    const idle = host([agent('a1')], { busy: async () => resolved('its session is open') })
    const canary = await runLaunchCanary('start', [], idle)
    expect(idle.ran).toEqual([])
    expect(canary.line).toBe('Launch check skipped when Seti started: no idle sandboxed agent to start.')
  })

  it('skips, without failing, an agent named that runs outside the sandbox', async () => {
    const alone = host([agent('off', { sandbox: false })])
    const canary = await runLaunchCanary('move', ['off'], alone)
    expect(alone.ran).toEqual([])
    expect(canary).toMatchObject({ state: 'skipped', launches: [] })
    expect(canary.line).toBe(
      'Launch check skipped after the root move: "Agent off" runs outside the sandbox, so there is no sandbox to start.',
    )
    const beside = host([agent('off', { sandbox: false }), agent('a1')])
    const both = await runLaunchCanary('move', ['off'], beside)
    expect(beside.ran).toEqual(['a1'])
    expect(both.state).toBe('passed')
  })

  it('joins a run already going when no agent is named', async () => {
    const fake = host([agent('a1')])
    const [first, second] = await Promise.all([
      runLaunchCanary('start', [], fake),
      runLaunchCanary('upgrade', [], fake),
    ])
    expect(second).toBe(first)
    expect(fake.ran).toEqual(['a1'])
  })
})
