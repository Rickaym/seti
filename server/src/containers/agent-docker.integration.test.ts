import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DOCKER_ACCESS_RESTART, SANDBOX_POLICY_DEFAULT, type Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { agentPathsOnDisk } from '../agent-paths.js'
import { binaryPath } from '../binaries.js'
import { tasks } from '../db.js'
import { dockerAccess } from '../docker-access.js'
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

  /** Runs a script in a sandbox of the agent: its own session's unless `terminal`, which only joins. */
  async function asAgent(script: string, options: { readOnly?: string[]; terminal?: boolean; as?: Task } = {}) {
    const agent = options.as ?? task
    const plan = await sandboxPlanFor(agent, await sandboxPolicy.get())
    const docker = { cap, cpu: { quota_percent: null } }
    const request = {
      ctx: { ...sandboxContext(), home },
      plan: { ...plan, readOnly: [...plan.readOnly, ...(options.readOnly ?? [])], docker },
      restartsEngine: options.terminal !== true,
    }
    const sandbox = await taskSandbox(agent, request)
    const scope: ScopePlan | null =
      scopes === null ? null : { host: scopes, taskId: agent.id, kind: 'shell', cap, cpu: { quota_percent: null } }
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

  it('keeps host-network containers from changing or reading the network the agent shares', async () => {
    const bb = 'seti-test/bb /bin/busybox'
    const out = await asAgent(
      [
        `docker run --rm --network host --cap-add NET_ADMIN ${bb} ip addr add 192.0.2.7/32 dev lo 2>&1`,
        'echo shared=$(grep -c 192.0.2.7 /proc/net/fib_trie)',
        `docker run --rm --network host --cap-add ALL --security-opt seccomp=unconfined ${bb} grep CapBnd /proc/self/status`,
        `docker run -d --name hostnet --network host ${bb} sleep 60 >/dev/null`,
        'docker exec --privileged hostnet /bin/busybox ip addr add 192.0.2.9/32 dev lo 2>&1; docker rm -f hostnet >/dev/null',
        'echo exec=$(grep -c 192.0.2.9 /proc/net/fib_trie)',
        `docker run --rm --cap-add NET_ADMIN ${bb} ip addr add 192.0.2.8/32 dev lo && echo own-network-ok`,
      ].join('\n'),
    )
    expect(out).toContain('ip: RTNETLINK answers: Operation not permitted')
    expect(out).toContain('shared=0')
    expect(out).toContain('exec=0')
    expect(out).toContain('own-network-ok')
    const bounding = BigInt(`0x${/CapBnd:\s*([0-9a-f]+)/.exec(out)?.[1] ?? '0'}`)
    for (const bit of [12n, 13n, 21n]) {
      expect(bounding & (1n << bit)).toBe(0n)
    }
    expect(bounding & 1n).toBe(1n)
  }, 240_000)

  it("sends pulls through the engine's disk gate to the agent's own proxy and its allowlist", async () => {
    const out = await asAgent('docker pull registry-1.docker.io/library/busybox:1.36 2>&1 | tail -2')
    expect(out).toMatch(/403|Forbidden|allowlist/)
    expect(out).not.toMatch(/507|connection refused|EOF/)
  }, 240_000)

  it('lets a terminal join the running engine, and restarts it only at the session after an access change', async () => {
    fs.writeFileSync(path.join(work, 'notes.txt'), 'PRIVATE-NOTE\n')
    await asAgent('docker run -d --name keep seti-test/bb /bin/busybox sleep 600 >/dev/null')
    const before = engineTarget(task.id)?.net
    const joined = await asAgent('docker ps -q --filter name=keep | wc -l', { readOnly: [extra], terminal: true })
    expect(joined.trim()).toBe('1')
    expect(engineTarget(task.id)?.net).toBe(before)
    await asAgent('true')
    expect(engineTarget(task.id)?.net).toBe(before)
    const hidden = [path.join(work, '.env'), path.join(work, 'notes.txt')]
    await sandboxPolicy.save({ ...SANDBOX_POLICY_DEFAULT, hidden_paths: hidden })
    const terminal = await asAgent('docker ps -q --filter name=keep | wc -l', { terminal: true })
    expect(terminal.trim()).toBe('1')
    expect(engineTarget(task.id)?.net).toBe(before)
    const session = await asAgent(
      `docker ps -q --filter name=keep | wc -l; docker run --rm -v ${work}:/w seti-test/bb /bin/busybox cat /w/notes.txt 2>&1`,
    )
    expect(engineTarget(task.id)?.net).not.toBe(before)
    expect(session).toMatch(/^0\n/)
    expect(session).not.toContain('PRIVATE-NOTE')
    expect(fs.readFileSync(path.join(engineDirs(agentPathsOnDisk(task.id)).tmp, 'engine.log'), 'utf8')).toContain(
      DOCKER_ACCESS_RESTART,
    )
  }, 240_000)

  it.skipIf((engineHost().host?.uids.length ?? 0) !== 1)(
    "tells a second agent's switch who holds this host's only slice, and starts its sandbox without Docker",
    async () => {
      const id = `docker-b-${String(Date.now())}`
      await tasks.insert({ id, title: 'second', repo_id: null, cwd: work, worktree: false, pr_urls: [] })
      await tasks.setDocker(id, true)
      const second = (await tasks.get(id)) ?? task
      expect(await asAgent('echo "host=${DOCKER_HOST:-none}"', { as: second })).toContain('host=none')
      const log = fs.readFileSync(path.join(engineDirs(agentPathsOnDisk(id)).tmp, 'engine.log'), 'utf8')
      expect(log).toContain('Docker is in use by docker; this host allows 1 at a time')
      expect(await dockerAccess(second, true)).toEqual({
        on: true,
        unavailable: 'in_use',
        holders: ['docker'],
        stopped: null,
      })
      await removeTaskSandbox(id)
    },
    240_000,
  )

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
    expect(fs.existsSync(engineDirs(agentPathsOnDisk(task.id)).data)).toBe(false)
  }, 240_000)
})
