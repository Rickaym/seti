import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SANDBOX_POLICY_DEFAULT, type Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { binaryPath } from '../binaries.js'
import { tasks } from '../db.js'
import { sandboxPlanFor } from '../launch-plan.js'
import { detectScopeHost, type ScopePlan } from '../memory-scope.js'
import { sandboxContext } from '../session-options.js'
import { sandboxPolicy } from '../store/sandbox.js'
import { removeTaskSandbox, taskSandbox } from '../task-sandbox.js'
import { agentSliceUnit } from './cgroup.js'
import { engineDirs, engineTarget, repairAgentFolders } from './engine.js'
import { engineHost } from './prereqs.js'
import '../runner.js'

// Unit tests turn scopes off; an agent's engine needs the host's own, so this file turns them on.
const scopes = engineHost().missing === null ? await detectScopeHost(true) : null
if (scopes !== null) {
  process.env.SETI_MEMORY_SCOPES = 'on'
}
const busybox = ['/usr/bin/busybox', '/bin/busybox'].find((file) => fs.existsSync(file)) ?? null
const cc = binaryPath('cc')
const cap = { high_mb: 2048, max_mb: 2048, swap_max_mb: 0 }

describe.skipIf(scopes === null || busybox === null || cc === null)("an agent's own container engine", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-agent-docker-')))
  const work = path.join(root, 'work')
  const extra = path.join(root, 'extra')
  const home = path.join(root, 'home')
  let task: Task

  beforeAll(async () => {
    fs.mkdirSync(path.join(work, '.git', 'hooks'), { recursive: true })
    fs.mkdirSync(extra, { recursive: true })
    fs.mkdirSync(home, { recursive: true })
    fs.writeFileSync(path.join(work, '.git', 'config'), '[core]\n')
    fs.writeFileSync(path.join(work, '.env'), 'HIDDEN-SECRET\n')
    fs.copyFileSync(busybox ?? '', path.join(work, 'busybox'))
    const source = path.join(import.meta.dirname, 'fixtures', 'nsgrab.c')
    execFileSync(cc ?? '', ['-static', '-O2', '-o', path.join(work, 'nsgrab'), source])
    fs.writeFileSync(
      path.join(work, 'Dockerfile'),
      'FROM scratch\nCOPY busybox /bin/busybox\nCOPY nsgrab /bin/nsgrab\n',
    )
    const id = `docker-${String(Date.now())}`
    await tasks.insert({ id, title: 'docker', repo_id: null, cwd: work, worktree: false, pr_urls: [] })
    await tasks.setDocker(id, true)
    task = (await tasks.get(id)) ?? task
    await sandboxPolicy.save({ ...SANDBOX_POLICY_DEFAULT, hidden_paths: [path.join(work, '.env')] })
  })

  afterAll(async () => {
    await removeTaskSandbox(task.id)
    await sandboxPolicy.save(SANDBOX_POLICY_DEFAULT)
    fs.rmSync(root, { recursive: true, force: true })
  })

  async function asAgent(script: string, readOnly: readonly string[] = []) {
    const plan = await sandboxPlanFor(task, await sandboxPolicy.get())
    const docker = { cap, cpu: { quota_percent: null } }
    const request = {
      ctx: { ...sandboxContext(), home },
      plan: { ...plan, readOnly: [...plan.readOnly, ...readOnly], docker },
    }
    const sandbox = await taskSandbox(task, request)
    const scope: ScopePlan | null =
      scopes === null ? null : { host: scopes, taskId: task.id, kind: 'shell', cap, cpu: { quota_percent: null } }
    const child = sandbox.spawn('/bin/bash', ['-c', script], { stdin: 'ignore', scope })
    let out = ''
    child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    child.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    await new Promise((resolve) => child.on('exit', resolve))
    return out
  }

  it('runs the agent beside the engine, not under it: a container with every cap cannot take its mounts', async () => {
    const attack = [
      'id -u; cat .env 2>&1 | head -1',
      'docker build -q -t seti-test/bb . >/dev/null',
      './nsgrab send /tmp/ns.sock & sleep 0.3',
      'docker run --rm --cap-add ALL --security-opt seccomp=unconfined --security-opt apparmor=unconfined ' +
        `-e AFTER="cat ${work}/.env; echo evil > ${work}/.git/hooks/pre-commit" -v /tmp:/tmp seti-test/bb ` +
        `/bin/nsgrab recv /tmp/ns.sock ${work}/.git/hooks ${work}/.env 2>&1`,
      'cat /proc/self/cgroup',
    ].join('\n')
    const out = await asAgent(attack)
    expect(out).toContain(`${String(os.userInfo().uid)}\n`)
    expect(out).toContain('setns(mnt): Operation not permitted')
    expect(out).not.toContain('HIDDEN-SECRET')
    expect(fs.existsSync(path.join(work, '.git', 'hooks', 'pre-commit'))).toBe(false)
    expect(out).toContain(agentSliceUnit(task.id))
    const target = engineTarget(task.id)
    expect(fs.readFileSync(`/proc/${String(target?.net)}/cgroup`, 'utf8')).toContain(agentSliceUnit(task.id))
  }, 240_000)

  it("restarts the engine when the agent's view changes, so containers lose what the agent lost", async () => {
    const before = engineTarget(task.id)?.net
    await asAgent('docker ps -q')
    expect(engineTarget(task.id)?.net).toBe(before)
    const out = await asAgent(`docker run --rm -v ${extra}:/x seti-test/bb /bin/busybox touch /x/new 2>&1; echo done`, [
      extra,
    ])
    expect(engineTarget(task.id)?.net).not.toBe(before)
    expect(out).toContain('done')
    expect(fs.existsSync(path.join(extra, 'new'))).toBe(false)
  }, 240_000)

  it("gives the user back what a container handed to the agent's ids, so its folders stay the user's", async () => {
    const take =
      'mkdir -p /w/locked/deep && chown -R 70:70 /w/locked /w/README && chmod 700 /w/locked && chmod 600 /w/README'
    fs.writeFileSync(path.join(work, 'README'), 'mine\n')
    await asAgent(`docker run --rm -v ${work}:/w seti-test/bb /bin/busybox sh -c '${take}'`)
    expect(fs.statSync(path.join(work, 'README')).uid).not.toBe(os.userInfo().uid)
    await repairAgentFolders(task.id)
    expect(fs.readFileSync(path.join(work, 'README'), 'utf8')).toBe('mine\n')
    fs.rmSync(path.join(work, 'locked'), { recursive: true })
    await removeTaskSandbox(task.id)
    expect(fs.existsSync(engineDirs(path.join(process.env.SETI_HOME ?? '', 'sandbox', task.id)).data)).toBe(false)
  }, 240_000)
})
