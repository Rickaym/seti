import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import net, { type AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { SANDBOX_POLICY_DEFAULT, type Task } from '@seti/shared'
import { Server, type ServerChannel } from 'ssh2'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { agentPathsOnDisk } from './agent-paths.js'
import { findBinary } from './binaries.js'
import { tasks } from './db.js'
import { sandboxPlanFor } from './launch-plan.js'
import './runner.js'
import { sandboxContext } from './session-options.js'
import { stopSshAgents } from './ssh-agent.js'
import { stopSshMasters } from './ssh-masters.js'
import { acceptHostKeys, checkHost } from './ssh-scan.js'
import { createSshHost, deleteSshHost, updateSshHost } from './ssh.js'
import { taskAccess } from './store/access.js'
import { sandboxPolicy } from './store/sandbox.js'
import { removeTaskSandbox, taskSandbox } from './task-sandbox.js'

const CANARY = 'canary-Pw-7f3a9c1e'
/** Matches the canary without holding it, so a sandbox's own command lines do not count. */
const SEEK = 'canary-P[w]-7f3a9c1e'
const TASK_ID = 'ssh-password-task'

const available = (() => {
  try {
    findBinary('socat')
    execFileSync(findBinary('bwrap'), ['--unshare-user', '--unshare-net', '--ro-bind', '/', '/', 'true'])
    return fs.existsSync('/usr/lib/openssh/sftp-server')
  } catch {
    return false
  }
})()

/** One login attempt the fake server saw: its method, and whether it carried the canary. */
interface Attempt {
  method: string
  canary: boolean
}

/** Runs a command or the real sftp-server for a session channel, ending it with the exit code. */
function run(channel: ServerChannel, program: string, args: string[]): void {
  const child = spawn(program, args, { stdio: 'pipe' })
  channel.pipe(child.stdin)
  child.stdout.pipe(channel, { end: false })
  child.stderr.pipe(channel.stderr, { end: false })
  child.on('close', (code) => {
    channel.exit(code ?? 1)
    channel.end()
  })
}

/** An ssh server on loopback that takes only `password`, runs commands here and serves sftp. */
async function passwordServer(dir: string, name: string, port = 0) {
  const keyFile = path.join(dir, name)
  if (!fs.existsSync(keyFile)) {
    execFileSync(findBinary('ssh-keygen'), ['-q', '-t', 'ed25519', '-N', '', '-f', keyFile])
  }
  const attempts: Attempt[] = []
  const clients = new Set<{ end: () => unknown }>()
  const server = new Server({ hostKeys: [fs.readFileSync(keyFile)] }, (client) => {
    clients.add(client)
    client.on('close', () => clients.delete(client))
    client.on('error', () => undefined)
    client.on('authentication', (ctx) => {
      const given = ctx.method === 'password' ? ctx.password : ''
      attempts.push({ method: ctx.method, canary: given.includes(CANARY) })
      if (ctx.method === 'password' && given === CANARY) {
        ctx.accept()
        return
      }
      ctx.reject(['password'])
    })
    client.on('ready', () => {
      client.on('tcpip', (accept, _reject, info) => {
        const channel = accept()
        const socket = net.connect(info.destPort, info.destIP)
        channel.pipe(socket).pipe(channel)
        socket.on('error', () => channel.end())
      })
      client.on('session', (accept) => {
        const session = accept()
        session.on('exec', (open, _reject, info) => {
          run(open(), '/bin/sh', ['-c', info.command])
        })
        session.on('subsystem', (open, reject, info) => {
          if (info.name === 'sftp') {
            run(open(), '/usr/lib/openssh/sftp-server', [])
          } else {
            reject()
          }
        })
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  return {
    port: (server.address() as AddressInfo).port,
    attempts,
    stop: async () => {
      const closed = new Promise<void>((resolve) => {
        server.close(() => {
          resolve()
        })
      })
      for (const client of clients) {
        client.end()
      }
      await closed
    },
  }
}

/** Every process under this one, as /proc shows their command lines and environments. */
function ownProcessText(pid = process.pid): string {
  let children: string[] = []
  try {
    children = fs.readFileSync(`/proc/${String(pid)}/task/${String(pid)}/children`, 'utf8').split(/\s+/)
  } catch {
    return ''
  }
  return children
    .filter((child) => child !== '')
    .map((child) => {
      const read = (what: string) => {
        try {
          return fs.readFileSync(`/proc/${child}/${what}`, 'utf8')
        } catch {
          return ''
        }
      }
      return `${read('cmdline')}\n${read('environ')}\n${ownProcessText(Number(child))}`
    })
    .join('\n')
}

describe.skipIf(!available)('a host that logs in with a password', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-ssh-password-')))
  const home = path.join(root, 'home')
  const work = path.join(root, 'work')
  const user = os.userInfo().username
  let task: Task
  let server: Awaited<ReturnType<typeof passwordServer>>
  const logged: string[] = []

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
    for (const dir of [home, work, path.join(root, 'remote')]) {
      fs.mkdirSync(dir, { recursive: true })
    }
    const write = process.stderr.write.bind(process.stderr)
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk, ...rest) => {
      logged.push(String(chunk))
      return write(chunk, ...(rest as []))
    })
    server = await passwordServer(root, 'host-a')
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
    stopSshMasters(TASK_ID)
    await stopSshAgents()
    await deleteSshHost('files').catch(() => undefined)
    await removeTaskSandbox(TASK_ID)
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
      { method: 'password', canary: true },
    ])
  }, 60_000)

  it('fails closed with a plain message on a wrong password', async () => {
    await updateSshHost('files', fields('not-the-password'))
    const check = await checkHost('files')
    expect(check.login.ok).toBe(false)
    expect(check.login.detail).toContain('Permission denied')
    expect(check.login.detail).not.toContain('not-the-password')
    await updateSshHost('files', fields(CANARY))
  }, 60_000)

  it('lets the agent use ssh, sftp, scp and rsync through the alias, with no trace of the password', async () => {
    await taskAccess.set(TASK_ID, 'ssh', 'files', true)
    const remote = path.join(root, 'remote')
    const config = '-F "$HOME/.ssh/config"'
    const out = await inSandbox(
      [
        'for i in $(seq 200); do [ -n "$(ls /run/seti-ssh-mux)" ] && break; sleep 0.1; done',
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
        `ssh ${config} -o ControlPath=none files true 2>&1 | grep -c 'Permission denied' || true`,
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

  it('reaches a password host through a password jump host, each with its own master', async () => {
    await createSshHost('inner', { ...fields(CANARY), jump: 'files' })
    try {
      expect((await checkHost('inner')).login).toEqual({ ok: true, detail: `Logged in as ${user} with its password` })
      await taskAccess.set(TASK_ID, 'ssh', 'inner', true)
      const out = await inSandbox(
        [
          'for i in $(seq 200); do [ "$(ls /run/seti-ssh-mux | wc -l)" -ge 2 ] && break; sleep 0.1; done',
          `ssh -F "$HOME/.ssh/config" inner 'echo inner-ok'`,
        ].join('\n'),
      )
      expect(out).toContain('inner-ok')
    } finally {
      await taskAccess.set(TASK_ID, 'ssh', 'inner', null)
      await deleteSshHost('inner')
    }
  }, 90_000)

  it('refuses a changed host key before it sends the password', async () => {
    await server.stop()
    const before = server.attempts.length
    const changed = await passwordServer(root, 'host-b', server.port)
    try {
      const check = await checkHost('files')
      expect(check.login.ok).toBe(false)
      expect(check.login.detail).toMatch(/Host key verification failed|IDENTIFICATION HAS CHANGED/)
      expect(changed.attempts.filter((attempt) => attempt.method === 'password')).toEqual([])
      expect(server.attempts).toHaveLength(before)
    } finally {
      await changed.stop()
      server = await passwordServer(root, 'host-a', server.port)
    }
  }, 60_000)
})
