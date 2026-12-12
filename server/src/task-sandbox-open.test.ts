import { execFileSync } from 'node:child_process'
import dgram from 'node:dgram'
import fs from 'node:fs'
import net, { type AddressInfo } from 'node:net'
import path from 'node:path'
import { SANDBOX_POLICY_DEFAULT, type Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { agentPaths } from './agent-paths.js'
import { createAgentRoot, rootWorkFolder } from './agent-root.js'
import { findBinary } from './binaries.js'
import { CLAUDE_HOME, SETI_HOME } from './config.js'
import { tasks } from './db.js'
import { launchPlan } from './launch-plan.js'
import './runner.js'
import { sandboxContext } from './session-options.js'
import { agentRoots } from './store/agent-roots.js'
import { sandboxPolicy } from './store/sandbox.js'
import { setHostNetwork } from './store/task-network.js'
import { removeTaskSandbox, taskSandbox } from './task-sandbox.js'

/** Roots and the fake home outside /tmp, where the sandbox links /tmp into the agent's own folder. */
const outside = await vi.hoisted(async () => {
  const nodeFs = await import('node:fs')
  const nodePath = await import('node:path')
  const base = nodePath.join((await import('node:os')).homedir(), '.cache')
  nodeFs.mkdirSync(base, { recursive: true })
  const dir = nodeFs.realpathSync(nodeFs.mkdtempSync(nodePath.join(base, 'seti-open-test-')))
  process.env.SETI_AGENTS_ROOT = nodePath.join(dir, 'agents')
  return dir
})

const available = (() => {
  try {
    findBinary('bwrap')
    findBinary('socat')
    execFileSync(findBinary('bwrap'), ['--unshare-user', '--unshare-net', '--ro-bind', '/', '/', 'true'])
    return true
  } catch {
    return false
  }
})()

async function rootedAgent(id: string): Promise<Task> {
  const root = createAgentRoot(id)
  await tasks.insert({ id, title: id, repo_id: null, cwd: rootWorkFolder(root), worktree: false, pr_urls: [] })
  await agentRoots.set(id, root)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('Task was not stored')
  }
  return task
}

/** Answers every datagram on loopback with `pong:` and what it got. */
async function udpEcho(): Promise<{ port: number; close: () => void }> {
  const socket = dgram.createSocket('udp4')
  socket.on('message', (message, from) => {
    socket.send(`pong:${message.toString().trim()}`, from.port, from.address)
  })
  await new Promise<void>((resolve) => {
    socket.bind(0, '127.0.0.1', resolve)
  })
  return {
    port: socket.address().port,
    close: () => {
      socket.close()
    },
  }
}

describe.skipIf(!available)('the open sandbox on Host network', () => {
  const home = path.join(outside, 'home')
  let open: Task
  let closed: Task
  let other: Task

  async function inSandbox(agent: Task, script: string): Promise<{ code: number | null; out: string }> {
    const plan = (await launchPlan(agent)).sandbox
    if (plan === null) {
      throw new Error('the agent has no sandbox')
    }
    const sandbox = await taskSandbox(agent, { ctx: { ...sandboxContext(), home }, plan })
    const child = sandbox.spawn('/bin/bash', ['-c', script], { stdin: 'ignore' })
    let out = ''
    child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    child.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    const code = await new Promise<number | null>((resolve) => child.on('exit', resolve))
    return { code, out }
  }

  beforeAll(async () => {
    fs.mkdirSync(home, { recursive: true })
    fs.mkdirSync(CLAUDE_HOME, { recursive: true })
    fs.mkdirSync(path.join(SETI_HOME, 'credentials'), { recursive: true })
    fs.writeFileSync(path.join(SETI_HOME, 'credentials', 'secret-key'), 'sealed\n')
    await sandboxPolicy.save(SANDBOX_POLICY_DEFAULT)
    const stamp = String(Date.now())
    open = await rootedAgent(`open-${stamp}`)
    await setHostNetwork(open.id, { reason: 'non_http', note: null })
    open = (await tasks.get(open.id)) ?? open
    closed = await rootedAgent(`closed-${stamp}`)
    other = await rootedAgent(`other-${stamp}`)
    fs.writeFileSync(path.join(agentPaths(other).files, 'notes.md'), 'theirs\n')
  })

  afterAll(async () => {
    for (const task of [open, closed, other]) {
      await removeTaskSandbox(task.id)
    }
    fs.rmSync(outside, { recursive: true, force: true })
  })

  it('plans the shape: the host network, the proxy on loopback, no engine and no ssh', async () => {
    const plan = await launchPlan(open)
    expect(plan.sandbox).toMatchObject({ network: 'host', grant: { loopback: true }, docker: null, ssh: null })
    expect((await launchPlan(closed)).sandbox?.network).toBe('own')
    const codex = await launchPlan({ ...open, runtime: 'codex' })
    expect(codex.sandbox?.network).toBe('own')
  })

  it('reaches a UDP echo on loopback, which the closed sandbox cannot', async () => {
    const echo = await udpEcho()
    try {
      const script = `echo ping | timeout 5 socat -t 2 - UDP:127.0.0.1:${String(echo.port)}; true`
      expect((await inSandbox(open, script)).out).toContain('pong:ping')
      expect((await inSandbox(closed, script)).out).not.toContain('pong:ping')
    } finally {
      echo.close()
    }
  })

  it('refuses to listen, so it serves no port, while UDP binds and outbound TCP connect', async () => {
    const host = net.createServer((socket) => socket.end('hello'))
    await new Promise<void>((resolve) => host.listen(0, '127.0.0.1', resolve))
    const port = (host.address() as AddressInfo).port
    const script = [
      "const net = require('node:net'); const dgram = require('node:dgram')",
      "const server = net.createServer().on('error', (e) => console.log('listen=' + e.code))",
      "server.listen(0, '127.0.0.1', () => { console.log('LISTENING'); server.close() })",
      "const udp = dgram.createSocket('udp4'); udp.bind(0, '127.0.0.1', () => { console.log('udp-bound'); udp.close() })",
      `net.connect(${String(port)}, '127.0.0.1').on('data', (d) => console.log('connected=' + d))`,
    ].join('\n')
    try {
      const plan = (await launchPlan(open)).sandbox
      if (plan === null) {
        throw new Error('the agent has no sandbox')
      }
      const sandbox = await taskSandbox(open, { ctx: { ...sandboxContext(), home }, plan })
      const child = sandbox.spawn(process.execPath, ['-e', script], { stdin: 'ignore' })
      let out = ''
      child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()))
      child.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString()))
      await new Promise((resolve) => child.on('exit', resolve))
      expect(out).toContain('listen=EPERM')
      expect(out).not.toContain('LISTENING')
      expect(out).toContain('udp-bound')
      expect(out).toContain('connected=hello')
    } finally {
      host.close()
    }
  })

  it('resolves names as this machine does', async () => {
    const script = ['cat /etc/resolv.conf', 'getent hosts localhost >/dev/null && echo local-name'].join('\n')
    const { code, out } = await inSandbox(open, script)
    expect(out).toContain(fs.readFileSync('/etc/resolv.conf', 'utf8').trim())
    expect(out).toContain('local-name')
    expect(code).toBe(0)
    let hostResolves = true
    try {
      execFileSync(findBinary('getent'), ['hosts', 'github.com'], { timeout: 10_000 })
    } catch {
      hostResolves = false
    }
    if (hostResolves) {
      expect((await inSandbox(open, 'getent hosts github.com >/dev/null && echo public-name')).out).toContain(
        'public-name',
      )
    }
  })

  it("cannot see the database socket, Seti's data, another agent's root or the user's runtime folder", async () => {
    const script = [
      'test -e /var/run/postgresql && echo DATABASE-SOCKET',
      'test -e /run/user && echo USER-RUNTIME',
      `test -e '${path.join(SETI_HOME, 'credentials', 'secret-key')}' && echo SETI-KEY`,
      `test -e '${agentPaths(other).files}/notes.md' && echo OTHER`,
      `test -e '${agentPaths(open).secrets}' && echo SECRETS`,
      'true',
    ].join('\n')
    const { code, out } = await inSandbox(open, script)
    for (const seen of ['DATABASE-SOCKET', 'USER-RUNTIME', 'SETI-KEY', 'OTHER', 'SECRETS']) {
      expect(out).not.toContain(seen)
    }
    expect(code).toBe(0)
  })

  it('sends HTTP through its proxy with the token, which the listener asks of everyone', async () => {
    const script = [
      'echo "proxy=$HTTPS_PROXY"',
      'echo "metadata=${AWS_EC2_METADATA_DISABLED:-}"',
      'echo "base=${ANTHROPIC_BASE_URL:-none}"',
      'bare=$(echo "$HTTPS_PROXY" | sed -E "s#//[^@]*@#//#")',
      'curl -s -o /dev/null -w "untokened=%{http_code}\\n" --proxy "$bare" http://example.com/ || true',
    ].join('\n')
    const { out } = await inSandbox(open, script)
    expect(out).toMatch(/proxy=http:\/\/seti:[0-9a-f]{32}@127\.0\.0\.1:\d+\n/)
    expect(out).toContain('metadata=true\n')
    expect(out).toContain('base=none\n')
    if (fs.existsSync('/usr/bin/curl')) {
      expect(out).toContain('untokened=407')
    }
  })
})
