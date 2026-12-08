import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SANDBOX_POLICY_DEFAULT, type Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { tasks } from '../db.js'
import { sandboxPlanFor } from '../launch-plan.js'
import { detectScopeHost } from '../memory-scope.js'
import { sandboxContext } from '../session-options.js'
import { sandboxPolicy } from '../store/sandbox.js'
import { removeTaskSandbox, taskSandbox } from '../task-sandbox.js'
import { engineDirs } from './engine.js'
import { engineHost } from './prereqs.js'
import '../runner.js'

// Unit tests turn scopes off; an agent's engine needs the host's own, so this file turns them on.
const ready = engineHost().missing === null && (await detectScopeHost(true)) !== null
if (ready) {
  process.env.SETI_MEMORY_SCOPES = 'on'
}
const busybox = ['/usr/bin/busybox', '/bin/busybox'].find((file) => fs.existsSync(file)) ?? null

describe.skipIf(!ready)("an agent's own container engine", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.homedir(), '.seti-agent-docker-test-')))
  const work = path.join(root, 'work')
  const home = path.join(root, 'home')
  let task: Task

  beforeAll(async () => {
    fs.mkdirSync(path.join(work, '.git', 'hooks'), { recursive: true })
    fs.writeFileSync(path.join(work, '.git', 'config'), '[core]\n')
    fs.mkdirSync(home, { recursive: true })
    fs.writeFileSync(path.join(work, 'Dockerfile'), 'FROM scratch\nCOPY busybox /bin/busybox\n')
    if (busybox !== null) {
      fs.copyFileSync(busybox, path.join(work, 'busybox'))
    }
    const id = `docker-${String(Date.now())}`
    await tasks.insert({ id, title: 'docker', repo_id: null, cwd: work, worktree: false, pr_urls: [] })
    await tasks.setDocker(id, true)
    const stored = await tasks.get(id)
    if (!stored) {
      throw new Error('Task was not stored')
    }
    task = stored
  })

  afterAll(async () => {
    await removeTaskSandbox(task.id)
    await sandboxPolicy.save(SANDBOX_POLICY_DEFAULT)
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('runs as the agent in its engine network, and containers cannot pass its locks', async () => {
    const plan = await sandboxPlanFor(task, await sandboxPolicy.get())
    const docker = { cap: { high_mb: 2048, max_mb: 2048, swap_max_mb: 0 }, cpu: { quota_percent: null } }
    const sandbox = await taskSandbox(task, { ctx: { ...sandboxContext(), home }, plan: { ...plan, docker } })
    const container = [
      'docker build -q -t seti-test/bb . >/dev/null',
      'docker run --rm -v "$PWD:/w" seti-test/bb /bin/busybox sh -c ' +
        '"echo evil > /w/.git/hooks/pre-commit || echo hooks-locked; echo x >> /w/.git/config || echo config-locked;' +
        ' /bin/busybox umount /w/.git/hooks || echo umount-refused; echo ok > /w/out.txt"',
      'docker run --rm --privileged seti-test/bb /bin/busybox true >/dev/null 2>&1 || echo privileged-refused',
    ]
    const script = [
      'id -u',
      'docker info --format "root={{.DockerRootDir}}"',
      'grep -c docker0 /proc/net/dev',
      ...(busybox === null ? [] : container),
    ].join('\n')
    const child = sandbox.spawn('/bin/bash', ['-c', script], { stdin: 'ignore' })
    let out = ''
    child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    child.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    expect(await new Promise((resolve) => child.on('exit', resolve))).toBe(0)
    expect(out).toContain(`${String(os.userInfo().uid)}\n`)
    expect(out).toContain(`root=${path.join(home, '.local/share/seti-containers')}`)
    expect(out).toContain('1\n')
    if (busybox !== null) {
      for (const word of ['hooks-locked', 'config-locked', 'umount-refused', 'privileged-refused']) {
        expect(out).toContain(word)
      }
      expect(fs.readFileSync(path.join(work, 'out.txt'), 'utf8')).toBe('ok\n')
      expect(fs.existsSync(path.join(work, '.git', 'hooks', 'pre-commit'))).toBe(false)
    }
    await removeTaskSandbox(task.id)
    expect(fs.existsSync(engineDirs(path.join(os.homedir(), '.seti', 'sandbox', task.id)).data)).toBe(false)
  }, 180_000)
})
