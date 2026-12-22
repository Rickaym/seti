import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LOGIN_REASONS, SANDBOX_POLICY_DEFAULT, type Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { agentPathsOnDisk } from './agent-paths.js'
import { tasks } from './db.js'
import { directAddress } from './egress-hosts.js'
import { sandboxPlanFor } from './launch-plan.js'
import './runner.js'
import { sandboxContext } from './session-options.js'
import { stopSshAgents } from './ssh-agent.js'
import { sshKeyService } from './ssh-key-service.js'
import { loginLimits } from './ssh-master-budget.js'
import { muxName } from './ssh-master.js'
import { masterTiming, stopSshMasters } from './ssh-masters.js'
import { acceptHostKeys, checkHost } from './ssh-scan.js'
import { createSshHost, deleteSshHost, sshChanged, updateSshHost } from './ssh.js'
import { taskAccess } from './store/access.js'
import { sandboxPolicy } from './store/sandbox.js'
import { sshHostStore } from './store/ssh.js'
import { routeEgressForTests } from './task-proxy.js'
import { removeTaskSandbox, taskSandbox } from './task-sandbox.js'
import { descendants, hostKey, ownProcessText, passwordServer, sshSandboxes } from './test-ssh-server.js'

const readCmdline = (pid: number) => {
  try {
    return fs.readFileSync(`/proc/${String(pid)}/cmdline`, 'utf8')
  } catch {
    return ''
  }
}

const CANARY = 'canary-Pw-7f3a9c1e'
/** Matches the canary without holding it, so a sandbox's own command lines do not count. */
const SEEK = 'canary-P[w]-7f3a9c1e'
const available = sshSandboxes()
const TASK_ID = 'ssh-password-task'

describe.skipIf(!available)('a host that logs in with a password', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-ssh-password-')))
  const home = path.join(root, 'home')
  const work = path.join(root, 'work')
  const user = os.userInfo().username
  let task: Task
  let server: Awaited<ReturnType<typeof passwordServer>>
  const logged: string[] = []
  /** Ports of the fixture sshds on loopback, which stand in for remote hosts; all else is checked. */
  const fixturePorts = new Set<number>()

  async function fixtureServer(...args: Parameters<typeof passwordServer>) {
    const started = await passwordServer(...args)
    fixturePorts.add(started.port)
    return started
  }

  async function inSandbox(script: string): Promise<string> {
    const plan = await sandboxPlanFor(task, await sandboxPolicy.get(), 'claude')
    const sandbox = await taskSandbox(task, { ctx: { ...sandboxContext(), home }, plan })
    const child = sandbox.spawn('/bin/bash', ['-c', script], { stdin: 'ignore' })
    let out = ''
    child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    child.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    await new Promise((resolve) => child.on('exit', resolve))
    return out
  }

  const fields = (password?: string) => ({
    hostname: '127.0.0.1',
    port: server.port,
    user,
    auth: 'password' as const,
    key_id: null,
    jump: null,
    options: [],
    ...(password === undefined ? {} : { password }),
  })

  beforeAll(async () => {
    routeEgressForTests({
      upstream: {
        address: async (name, at) => (fixturePorts.has(at) ? { host: name, port: at } : directAddress(name, at)),
      },
      refused: () => undefined,
    })
    Object.assign(loginLimits, { gapMs: 100 })
    for (const dir of [home, work, path.join(root, 'remote')]) {
      fs.mkdirSync(dir, { recursive: true })
    }
    const write = process.stderr.write.bind(process.stderr)
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk, ...rest) => {
      logged.push(String(chunk))
      return write(chunk, ...(rest as []))
    })
    server = await fixtureServer(root, 'host-a', CANARY)
    await sandboxPolicy.save(SANDBOX_POLICY_DEFAULT)
    await tasks.insert({ id: TASK_ID, title: 'files', repo_id: null, cwd: work, worktree: false, pr_urls: [] })
    const stored = await tasks.get(TASK_ID)
    if (stored === undefined) {
      throw new Error('Task was not stored')
    }
    task = stored
    await createSshHost('files', fields(CANARY))
  })

  afterAll(async () => {
    Object.assign(loginLimits, { gapMs: 10_000 })
    await stopSshMasters(TASK_ID)
    await stopSshAgents()
    await deleteSshHost('files').catch(() => undefined)
    await removeTaskSandbox(TASK_ID)
    routeEgressForTests(null)
    await server.stop()
    vi.restoreAllMocks()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('sends the password only once its host key is pinned, and logs in with it', async () => {
    const first = await checkHost('files')
    expect(first.login).toEqual({
      ok: false,
      detail: 'Trust its host key, then check again to log in with the password',
    })
    expect(server.attempts.filter((attempt) => attempt.method === 'password')).toEqual([])
    await acceptHostKeys(first.keys.map((entry) => entry.line))
    const second = await checkHost('files')
    expect(second.login).toEqual({ ok: true, detail: `Logged in as ${user} with its password` })
    expect(server.attempts.filter((attempt) => attempt.method === 'password')).toEqual([
      { method: 'password', password: true },
    ])
  }, 60_000)

  it('fails closed with a plain message on a wrong password', async () => {
    await updateSshHost('files', fields('not-the-password'))
    const check = await checkHost('files')
    expect(check.login.ok).toBe(false)
    expect(check.login.detail).toBe(LOGIN_REASONS.refused)
    expect(check.login.detail).not.toContain('not-the-password')
    expect((await sshHostStore.refusals()).get('files')?.reason).toBe(LOGIN_REASONS.refused)
    await updateSshHost('files', fields(CANARY))
    expect((await sshHostStore.refusals()).has('files')).toBe(false)
  }, 60_000)

  it('lets the agent use ssh, sftp, scp and rsync through the alias, with no trace of the password', async () => {
    await taskAccess.set(TASK_ID, 'ssh', 'files', true)
    const remote = path.join(root, 'remote')
    const config = '-F "$HOME/.ssh/config"'
    const out = await inSandbox(
      [
        `ssh ${config} files 'echo ssh-$((40+2))'`,
        'echo payload > /tmp/up.txt',
        `printf 'put /tmp/up.txt ${remote}/sftp.txt\\nget ${remote}/sftp.txt /tmp/down.txt\\n' > /tmp/batch`,
        `sftp ${config} -b /tmp/batch files >/dev/null && cat /tmp/down.txt`,
        `scp ${config} /tmp/up.txt files:${remote}/scp.txt && echo scp-ok`,
        `rsync -e "ssh ${config}" /tmp/up.txt files:${remote}/rsync.txt && echo rsync-ok`,
        `grep -rl '${SEEK}' "$HOME" /tmp /run 2>/dev/null | wc -l`,
        `env | grep -c '${SEEK}' || true`,
        `cat /proc/[0-9]*/cmdline /proc/[0-9]*/environ 2>/dev/null | tr '\\0' '\\n' | grep -c '${SEEK}' || true`,
        'ls /run/seti-askpass 2>/dev/null | wc -l',
        `ssh ${config} -o ControlPath=none files true 2>&1 | grep -c 'Seti is logged in to files' || true`,
      ].join('\n'),
    )
    expect(out).toContain('ssh-42\npayload\nscp-ok\nrsync-ok\n0\n0\n0\n0\n1\n')
    for (const name of ['sftp.txt', 'scp.txt', 'rsync.txt']) {
      expect(fs.readFileSync(path.join(remote, name), 'utf8')).toBe('payload\n')
    }
    expect(ownProcessText()).not.toContain(CANARY)
    const state = agentPathsOnDisk(TASK_ID).state
    const written = fs
      .readdirSync(state, { recursive: true, encoding: 'utf8' })
      .map((name) => path.join(state, name))
      .filter((file) => fs.lstatSync(file).isFile())
    expect(written.length).toBeGreaterThan(0)
    expect(written.filter((file) => fs.readFileSync(file, 'utf8').includes(CANARY))).toEqual([])
    expect(logged.join('')).not.toContain(CANARY)
  }, 90_000)

  it('stops the master and leaves no password behind once the agent loses the host', async () => {
    const master = () => descendants().filter((pid) => readCmdline(pid).includes('/run/seti-askpass/askpass'))
    expect(master().length).toBeGreaterThan(0)
    await taskAccess.set(TASK_ID, 'ssh', 'files', false)
    await sshChanged()
    await vi.waitFor(() => {
      expect(master()).toEqual([])
    }, 10_000)
    expect(ownProcessText()).not.toContain(CANARY)
    await taskAccess.set(TASK_ID, 'ssh', 'files', true)
  }, 30_000)

  it('reaches a password host through a password jump host, each with its own master', async () => {
    await createSshHost('inner', { ...fields(CANARY), jump: 'files' })
    try {
      expect((await checkHost('inner')).login).toEqual({ ok: true, detail: `Logged in as ${user} with its password` })
      await taskAccess.set(TASK_ID, 'ssh', 'inner', true)
      const out = await inSandbox([`ssh -F "$HOME/.ssh/config" inner 'echo inner-ok'`].join('\n'))
      expect(out).toContain('inner-ok')
    } finally {
      await taskAccess.set(TASK_ID, 'ssh', 'inner', null)
      await deleteSshHost('inner')
    }
  }, 90_000)

  it('keeps a key jump host working for the master when the agent empties its own ssh-agent', async () => {
    const key = await sshKeyService.generate('gate key')
    const gate = await fixtureServer(root, 'gate', CANARY, { keys: [key.public_key] })
    const deep = await fixtureServer(root, 'deep', CANARY)
    try {
      await createSshHost('gate', { ...fields(), port: gate.port, auth: 'key', key_id: key.id, password: undefined })
      await createSshHost('deep', { ...fields(CANARY), hostname: 'localhost', port: deep.port, jump: 'gate' })
      await acceptHostKeys([hostKey(root, 'gate').line(gate.port), hostKey(root, 'deep').line(deep.port, 'localhost')])
      await taskAccess.set(TASK_ID, 'ssh', 'deep', true)
      const out = await inSandbox(
        [
          `ssh -F "$HOME/.ssh/config" deep 'echo deep-ok'`,
          'ssh-add -D 2>&1',
          `ssh -F "$HOME/.ssh/config" -O exit deep 2>&1`,
          'sleep 0.3',
          `ssh -F "$HOME/.ssh/config" deep 'echo again-ok'`,
        ].join('\n'),
      )
      expect(out).toContain('deep-ok')
      expect(out).toContain('again-ok')
      expect(deep.sent()).toBe(2)
      expect((await sshHostStore.refusals()).has('deep')).toBe(false)
    } finally {
      await taskAccess.set(TASK_ID, 'ssh', 'deep', null)
      await deleteSshHost('deep')
      await deleteSshHost('gate')
      await sshKeyService.remove(key.id)
      await Promise.all([gate.stop(), deep.stop()])
    }
  }, 90_000)

  it('serves each use of a gateway that ends the connection after a session, and says why when it cannot', async () => {
    const gw = await fixtureServer(root, 'gw', CANARY, { gateway: { closeAfterSession: true } })
    const remote = path.join(root, 'remote')
    const config = '-F "$HOME/.ssh/config"'
    try {
      await createSshHost('gw', { ...fields(CANARY), port: gw.port })
      await acceptHostKeys([hostKey(root, 'gw').line(gw.port)])
      await taskAccess.set(TASK_ID, 'ssh', 'gw', true)
      const out = await inSandbox(
        [
          `ssh ${config} gw 'echo one'`,
          `ssh ${config} gw 'echo two'`,
          'echo payload > /tmp/gw.txt',
          `scp ${config} /tmp/gw.txt gw:${remote}/gw.txt && echo three`,
        ].join('\n'),
      )
      expect(out).toContain('one\ntwo\nthree\n')
      expect(gw.logins()).toBe(3)
      Object.assign(loginLimits, { count: 3 })
      const limited = await inSandbox(`ssh ${config} gw true 2>&1`)
      expect(limited).toMatch(/Seti logs in to gw again at \d\d:\d\d:\d\d UTC/)
      expect(gw.logins()).toBe(3)
    } finally {
      Object.assign(loginLimits, { count: 10 })
      await taskAccess.set(TASK_ID, 'ssh', 'gw', null)
      await deleteSshHost('gw')
      await gw.stop()
    }
  }, 90_000)

  it('uses a fresh login for each SFTP batch when a gateway silently stalls on reuse', async () => {
    const previous = masterTiming.sessionWaitMs
    const slow = await passwordServer(root, 'slow', CANARY, { gateway: { stallOnReuse: true } })
    const file = path.join(root, 'remote', 'sample.txt')
    fs.writeFileSync(file, 'downloaded')
    try {
      const state = await createSshHost('slow', { ...fields(CANARY), port: slow.port, fresh_connection: true })
      expect(state.hosts.find((h) => h.alias === 'slow')?.fresh_connection).toBe(true)
      await acceptHostKeys([hostKey(root, 'slow').line(slow.port)])
      await taskAccess.set(TASK_ID, 'ssh', 'slow', true)
      const out = await inSandbox(
        [
          `printf 'ls ${file}\\n' > /tmp/list`,
          `printf 'get ${file} /tmp/download\\n' > /tmp/get`,
          'timeout 15 sftp -F "$HOME/.ssh/config" -b /tmp/list slow 2>&1 && echo listed',
          'timeout 15 sftp -F "$HOME/.ssh/config" -b /tmp/get slow 2>&1 && cat /tmp/download',
        ].join('\n'),
      )
      expect(out).toContain('listed')
      expect(out).toContain('downloaded')
      expect(slow.logins()).toBe(2)
      masterTiming.sessionWaitMs = 200
      const concurrent = await inSandbox(
        [
          `ssh -F "$HOME/.ssh/config" slow 'echo start; sleep 3; echo finished' >/tmp/first &`,
          'pid=$!',
          'for i in {1..100}; do test -s /tmp/first && break; sleep .05; done',
          'timeout 5 ssh -F "$HOME/.ssh/config" slow true 2>&1',
          'wait "$pid" && cat /tmp/first',
        ].join('\n'),
      )
      expect(concurrent).toContain('still busy')
      expect(concurrent).toContain('finished')
      expect(slow.logins()).toBe(3)
    } finally {
      masterTiming.sessionWaitMs = previous
      await taskAccess.set(TASK_ID, 'ssh', 'slow', null)
      await deleteSshHost('slow')
      await slow.stop()
    }
  }, 60000)

  it('learns a gateway that takes two sessions per connection after one failed use, and says why', async () => {
    const two = await fixtureServer(root, 'two', CANARY, { gateway: { dropAtSession: 2 } })
    const config = '-F "$HOME/.ssh/config"'
    try {
      await createSshHost('two', { ...fields(CANARY), port: two.port })
      await acceptHostKeys([hostKey(root, 'two').line(two.port)])
      await taskAccess.set(TASK_ID, 'ssh', 'two', true)
      const uses = Array.from({ length: 8 }, (_, at) => `ssh ${config} two 'echo use-${String(at)}' 2>&1`)
      const out = await inSandbox(uses.join('\n'))
      expect(out.match(/use-\d/g)).toEqual(['use-0', 'use-1', 'use-3', 'use-4', 'use-5', 'use-6', 'use-7'])
      expect(out).toContain('Seti is logged in to two now; run the command again.')
      expect(two.logins()).toBe(4)
    } finally {
      await taskAccess.set(TASK_ID, 'ssh', 'two', null)
      await deleteSshHost('two')
      await two.stop()
    }
  }, 90_000)

  it('says Seti is not answering when its wake socket is gone, not a stale line', async () => {
    const out = await inSandbox(`"$HOME/.ssh/seti-why" ${muxName('files')} files gone.w; echo "rc=$?"`)
    expect(out).toContain('Seti is not answering, as while it restarts; try files again in a few seconds.')
    expect(out).toContain('rc=1')
  }, 60_000)

  it('refuses a changed host key before it sends the password', async () => {
    await server.stop()
    const before = server.attempts.length
    const changed = await fixtureServer(root, 'host-b', CANARY, { port: server.port })
    try {
      const check = await checkHost('files')
      expect(check.login.ok).toBe(false)
      expect(check.login.detail).toBe(LOGIN_REASONS.hostKey)
      expect(changed.attempts.filter((attempt) => attempt.method === 'password')).toEqual([])
      expect(server.attempts).toHaveLength(before)
    } finally {
      await changed.stop()
      server = await fixtureServer(root, 'host-a', CANARY, { port: server.port })
    }
  }, 60_000)
})
