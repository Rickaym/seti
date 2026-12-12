import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { newAgentRoot } from './agent-paths.js'
import { findBinary } from './binaries.js'
import { SANDBOX_ROOT } from './config.js'
import type * as Engine from './containers/engine.js'
import { engineTarget, stopEngine } from './containers/engine.js'
import { sql } from './db.js'
import { engineRecords } from './root-move-docker-records.js'
import { operatorChecks } from './root-move-operator.js'
import { planRootMove } from './root-move-plan.js'
import { undoRootMove } from './root-move-undo.js'
import { verifyRootMove } from './root-move-verify.js'
import { moveIntoRoot } from './root-move.js'
import { sandboxContext } from './session-options.js'
import { setSharing } from './shares.js'
import { auditEvents } from './store/audit.js'
import { removeTaskSandbox } from './task-sandbox.js'
import { dockerOn } from './test-agent-shapes.js'
import { listing, oldAgent, reload, write, type OldAgent } from './test-old-agent.js'

vi.mock('./containers/engine.js', async (original) => ({
  ...(await original<typeof Engine>()),
  engineTarget: vi.fn(() => null),
  stopEngine: vi.fn(async () => Promise.resolve()),
}))

const bwrap = (() => {
  try {
    execFileSync(findBinary('bwrap'), ['--unshare-user', '--unshare-net', '--ro-bind', '/', '/', 'true'])
    return true
  } catch {
    return false
  }
})()

beforeAll(async () => {
  await setSharing(true)
})

afterEach(() => {
  vi.mocked(engineTarget).mockReturnValue(null)
  vi.mocked(stopEngine).mockClear()
})

const STORAGE = path.join('home', '.local', 'share', 'seti-containers')
/** A file in the agent's own /tmp, as its sandbox and engine see it. */
const TMP_LOG = path.posix.join('/tmp', 'build.log')

/** Whose engine storage a record goes in: an agent's sandbox folder. */
type Owner = Pick<OldAgent, 'sandbox'> & { task: { id: string } }

/** What a container's record says: what it binds, its restart policy and how it last stopped. */
interface ContainerSpec {
  binds: string[]
  restart?: string
  running?: boolean
  labels?: Record<string, string>
  exitCode?: number
  manual?: boolean
  started?: boolean
}

/** A container record as the agent's engine writes it, binding each path; returns its id. */
function container(agent: Owner, name: string, spec: ContainerSpec): string {
  const id = createHash('sha256').update(`${agent.task.id} ${name}`).digest('hex')
  const dir = path.join(agent.sandbox, STORAGE, 'containers', id)
  const binds = spec.binds.map((source, i): [string, object] => [
    `/mnt/${String(i)}`,
    { Source: source, Type: 'bind', RW: true },
  ])
  const config = {
    ID: id,
    Name: `/${name}`,
    State: { Running: spec.running ?? false, ExitCode: spec.exitCode ?? 0 },
    Config: { Labels: spec.labels ?? {} },
    MountPoints: Object.fromEntries([...binds, ['/data', { Name: 'data', Type: 'volume', Source: '/x/_data' }]]),
    HasBeenStartedBefore: spec.started ?? true,
    HasBeenManuallyStopped: spec.manual ?? false,
  }
  write(path.join(dir, 'config.v2.json'), JSON.stringify(config), 0o600)
  write(path.join(dir, 'hostconfig.json'), JSON.stringify({ RestartPolicy: { Name: spec.restart ?? 'no' } }), 0o600)
  return id
}

/** A local volume that binds a host folder, as `docker volume create -o o=bind` makes one. */
function bindVolume(agent: OldAgent, name: string, device: string): void {
  const opts = { MountType: 'none', MountOpts: 'bind', MountDevice: device }
  write(path.join(agent.sandbox, STORAGE, 'volumes', name, 'opts.json'), JSON.stringify(opts), 0o600)
}

/** An idle agent with Docker on whose engine holds a web container and a bind volume. */
async function dockerAgent(title: string): Promise<OldAgent & { web: string }> {
  const agent = await oldAgent(title)
  await dockerOn(agent.task.id)
  const home = sandboxContext().home
  const labels = {
    'com.docker.compose.project': path.basename(agent.work),
    'com.docker.compose.project.working_dir': agent.work,
  }
  const binds = [agent.clone, path.join(home, '.cache', 'uv'), TMP_LOG, path.join(agent.work, 'data')]
  const web = container(agent, 'web', { binds, labels })
  bindVolume(agent, 'notes', path.join(agent.work, 'notes'))
  return { ...agent, task: await reload(agent.task.id), web }
}

describe("a container's restart policy in its record", () => {
  it('starts it with its engine as dockerd decides at its start', async () => {
    const id = randomUUID()
    const owner = { task: { id }, sandbox: path.join(SANDBOX_ROOT, id) }
    const cases: [string, Omit<ContainerSpec, 'binds'>, string | null][] = [
      ['always', { restart: 'always', manual: true }, 'always'],
      ['unless', { restart: 'unless-stopped' }, 'unless-stopped'],
      ['unless-stopped-by-hand', { restart: 'unless-stopped', manual: true }, null],
      ['failed', { restart: 'on-failure', exitCode: 1 }, 'on-failure'],
      ['cut-off', { restart: 'on-failure', running: true }, 'on-failure'],
      ['exited', { restart: 'on-failure' }, null],
      ['never-started', { restart: 'always', started: false }, null],
      ['none', {}, null],
    ]
    for (const [name, spec] of cases) {
      container(owner, name, { binds: [], ...spec })
    }
    const { records } = await engineRecords(path.join(owner.sandbox, STORAGE), newAgentRoot(id))
    const restarts = Object.fromEntries(records.map((record) => [record.name, record.restarts]))
    expect(restarts).toEqual(Object.fromEntries(cases.map(([name, , expected]) => [name, expected])))
  })
})

const asRoot = process.getuid?.() === 0

describe('engine records Seti may not read', () => {
  it.skipIf(asRoot)('counts them, never as an empty engine, and reads the rest', async () => {
    const id = randomUUID()
    const owner = { task: { id }, sandbox: path.join(SANDBOX_ROOT, id) }
    container(owner, 'readable', { binds: [] })
    const hidden = container(owner, 'hidden', { binds: [] })
    const config = path.join(owner.sandbox, STORAGE, 'containers', hidden, 'config.v2.json')
    fs.chmodSync(config, 0o000)
    const data = path.join(owner.sandbox, STORAGE)
    const read = await engineRecords(data, newAgentRoot(id))
    expect(read.records.map((record) => record.name)).toEqual(['readable'])
    expect(read.unreadable).toBe(1)
    const containers = path.join(data, 'containers')
    fs.chmodSync(containers, 0o100)
    expect(await engineRecords(data, newAgentRoot(id))).toEqual({ records: [], unreadable: 1 })
    fs.chmodSync(containers, 0o700)
    fs.chmodSync(config, 0o600)
  })
})

const fakeEngine = (ids: string[]) => vi.fn(async () => Promise.resolve({ ids, running: [] }))

describe('an agent with its own Docker engine', () => {
  it('moves its engine storage with its home and keeps every bind source, as verify proves', async () => {
    const agent = await dockerAgent('Docker web')
    const { plan } = await planRootMove(agent.task)
    expect(plan?.kind).toBe('own Docker')
    const [check] = await operatorChecks(agent.task.id)
    expect(check).toMatchObject({ state: 'ready', held: null })
    const web = check?.containers.find((line) => line.startsWith('container web '))
    expect(web).toContain(`container web (${agent.web.slice(0, 12)}): keeps working`)
    expect(web).toContain(`${agent.clone} resolves to ${path.join(check?.root ?? '', 'rw', 'work', 'widget')}`)
    expect(web).toContain(`${TMP_LOG} resolves to ${path.join(check?.root ?? '', 'rw', 'tmp', 'build.log')}`)
    expect(web).toContain(`docker compose in ${path.join(check?.root ?? '', 'rw', 'work')} names its project work`)
    expect(check?.containers).toContainEqual(expect.stringMatching(/^volume notes: keeps working; .*notes resolves to/))

    const before = await listing()
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    const task = await reload(agent.task.id)
    const config = path.join(task.root ?? '', 'rw', STORAGE, 'containers', agent.web, 'config.v2.json')
    expect(fs.existsSync(config)).toBe(true)

    const engine = fakeEngine([agent.web])
    const checks = await verifyRootMove(task.id, undefined, engine)
    await removeTaskSandbox(task.id)
    expect(checks.filter((each) => each.problem !== null)).toEqual([])
    expect(engine).toHaveBeenCalledOnce()
    const names = checks.map((each) => each.check)
    expect(names).toContainEqual(`the Docker engine's records at ${path.join(task.root ?? '', 'rw', STORAGE)}`)
    expect(names).toContainEqual('its Docker engine starts on the moved storage and lists its containers: 1 listed')
    if (bwrap) {
      const id = agent.web.slice(0, 12)
      expect(names).toContainEqual(`container web (${id}) binds ${agent.clone} as before`)
      expect(names).toContainEqual(`container web (${id}) binds ${TMP_LOG} as before`)
      expect(names).toContainEqual(`container web (${id}) binds ${path.join(agent.work, 'data')} as before`)
      expect(names).toContainEqual(`volume notes (notes) binds ${path.join(agent.work, 'notes')} as before`)
    }

    expect(await undoRootMove(task.id)).toMatchObject({ undone: true })
    const mine = (files: Map<string, string>) => [...files].filter(([file]) => file.includes(STORAGE))
    expect(mine(await listing())).toEqual(mine(before))
  }, 120_000)

  it('refuses without the flag when a container needs recreating, and never removes it', async () => {
    const agent = await dockerAgent('Docker legacy')
    const legacy = container(agent, 'legacy', { binds: [sandboxContext().home] })
    const [check] = await operatorChecks(agent.task.id)
    expect(check?.held).toBe('containers need recreating after the move (legacy); move it by hand')
    expect(check?.containers).toContainEqual(
      `container legacy (${legacy.slice(0, 12)}): needs recreating: it binds ${sandboxContext().home}, ` +
        "which after the move holds links into the agent's home, not the home",
    )
    const before = await listing()
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toEqual({
      moved: false,
      lasting: true,
      reason:
        'containers need recreating after the move: legacy; ' +
        `run seti roots move ${agent.task.id} --recreate-containers to move it anyway`,
    })
    expect(await listing()).toEqual(before)

    const moved = await moveIntoRoot(agent.task.id, { operator: true, recreateContainers: true })
    expect(moved).toMatchObject({ moved: true })
    const root = (await reload(agent.task.id)).root ?? ''
    expect(fs.existsSync(path.join(root, 'rw', STORAGE, 'containers', legacy, 'config.v2.json'))).toBe(true)
    const [audited] = await auditEvents.ofSubject('task.root_moved', agent.task.id)
    expect(audited?.detail.containers_to_recreate).toEqual([legacy])
  }, 120_000)

  it('waits while a container runs, and stops an idle engine for the move', async () => {
    const agent = await dockerAgent('Docker running')
    container(agent, 'api', { binds: [], running: true })
    vi.mocked(engineTarget).mockReturnValue({ user: 1, net: 1 })
    const [waiting] = await operatorChecks(agent.task.id)
    expect(waiting).toMatchObject({ state: 'waiting', reason: 'its containers run: api; stop them first' })
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({
      moved: false,
      lasting: false,
      reason: 'its containers run: api; stop them first',
    })
    expect(stopEngine).not.toHaveBeenCalled()
    container(agent, 'api', { binds: [] })
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    expect(stopEngine).toHaveBeenCalledWith(agent.task.id)
  }, 120_000)

  it('verify starts no engine whose containers would start with it', async () => {
    const agent = await dockerAgent('Docker restarts')
    container(agent, 'db', { binds: [], restart: 'unless-stopped' })
    const [check] = await operatorChecks(agent.task.id)
    expect(check?.held).toBe(
      'containers start with its engine (db), so verify cannot start it; move and check it by hand',
    )
    expect(check?.containers).toContainEqual(expect.stringMatching(/^container db \(\w+\), starts with its engine/))
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    const engine = fakeEngine([])
    const checks = await verifyRootMove(agent.task.id, async () => Promise.resolve(null), engine)
    expect(engine).not.toHaveBeenCalled()
    expect(checks.find((each) => each.check.startsWith('its Docker engine starts'))?.problem).toBe(
      'not started: it would start db by their restart policy; verify starts none',
    )
  }, 120_000)

  it.skipIf(asRoot)(
    'names records Seti cannot read, holds the move for the flag, and verify lists',
    async () => {
      const agent = await dockerAgent('Docker unreadable')
      const containers = path.join(agent.sandbox, STORAGE, 'containers')
      fs.chmodSync(containers, 0o100)
      const unread = "its engine's records cannot be read by Seti: 1 entries unreadable"
      const [check] = await operatorChecks(agent.task.id)
      expect(check?.containers[0]).toBe(unread)
      expect(check?.held).toBe(`${unread}; move it by hand`)
      expect(await moveIntoRoot(agent.task.id, { operator: true })).toEqual({
        moved: false,
        lasting: true,
        reason: `${unread}; run seti roots move ${agent.task.id} --recreate-containers to move it anyway`,
      })
      expect(await moveIntoRoot(agent.task.id, { operator: true, recreateContainers: true })).toMatchObject({
        moved: true,
      })
      const root = (await reload(agent.task.id)).root ?? ''
      const [audited] = await auditEvents.ofSubject('task.root_moved', agent.task.id)
      expect(audited?.detail.engine_records_unreadable).toBe(1)

      const engine = fakeEngine([agent.web])
      const checks = await verifyRootMove(agent.task.id, async () => Promise.resolve(null), engine)
      fs.chmodSync(path.join(root, 'rw', STORAGE, 'containers'), 0o700)
      expect(checks.filter((each) => each.problem !== null)).toEqual([])
      expect(checks).toContainEqual({
        check: `the Docker engine's records at ${path.join(root, 'rw', STORAGE)}`,
        problem: null,
        note: "Seti cannot read 1 entries; the engine's own listing is the proof",
      })
      expect(checks.map((each) => each.check)).toContainEqual(
        'its Docker engine starts on the moved storage and lists its containers: 1 listed',
      )
    },
    120_000,
  )

  it("says an unsandboxed agent's docker is the user's engine, which Seti does not read", async () => {
    const agent = await dockerAgent('Docker outside')
    await sql`UPDATE task SET sandbox = 0 WHERE id = ${agent.task.id}`
    const [check] = await operatorChecks(agent.task.id)
    expect(check?.containers[0]).toBe(
      "it runs outside the sandbox, so its docker is the user's engine; Seti reads only its own engine's storage",
    )
  })

  it('refuses records it cannot read without following a link', async () => {
    const agent = await dockerAgent('Docker planted')
    const config = path.join(agent.sandbox, STORAGE, 'containers', agent.web, 'config.v2.json')
    const outside = path.join(path.dirname(agent.sandbox), `planted-${agent.task.id.slice(0, 8)}.json`)
    fs.renameSync(config, outside)
    fs.symlinkSync(outside, config)
    const { refusal } = await planRootMove(agent.task)
    expect(refusal?.lasting).toBe(true)
    expect(refusal?.reason).toContain(`${config} cannot be read as a record of the engine`)
    const storage = path.join(agent.sandbox, STORAGE)
    fs.renameSync(storage, `${storage}-real`)
    fs.symlinkSync(`${storage}-real`, storage)
    expect((await planRootMove(agent.task)).refusal?.reason).toContain(`${storage} is a link`)
  })
})
