import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { loginLimits } from './ssh-master-budget.js'
import { stateFile } from './ssh-master-wake.js'
import { masterSocket } from './ssh-master.js'
import { demandSshMaster, masterTiming } from './ssh-masters.js'
import { deleteSshHost } from './ssh.js'
import { mastersHarness, settle } from './test-ssh-masters.js'
import { passwordServer, sshSandboxes, type Gateway } from './test-ssh-server.js'

const CANARY = 'canary-Gateway-93d1'
const available = sshSandboxes()
const LIMITS = { ...loginLimits }

describe.skipIf(!available)('a password host behind a managed gateway', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-ssh-gateway-')))
  const { pinnedHost, open, use, stdioForward, exit, up, close } = mastersHarness(root, CANARY)

  /** A gateway host the task's masters log in to on demand, as each use of the agent asks. */
  async function gateway(alias: string, behaviour: Gateway) {
    const server = await passwordServer(root, `key-${alias}`, CANARY, { gateway: behaviour })
    await pinnedHost(alias, server.port, `key-${alias}`)
    const dirs = await open(`${alias}-a`, alias)
    /** One use as the agent's ssh makes it: ask Seti for the master, then run through it. */
    const useOnce = async (command = 'true', task = 'a') =>
      (await demandSshMaster(`${alias}-${task}`, alias)) && (await use(task === 'a' ? dirs : other, alias, command))
    const other = await open(`${alias}-b`, alias)
    return {
      server,
      dirs,
      other,
      useOnce,
      cleanup: async () => {
        await server.stop()
        await deleteSshHost(alias)
      },
    }
  }

  beforeAll(() => {
    Object.assign(loginLimits, { gapMs: 50 })
  })

  afterEach(async () => {
    Object.assign(loginLimits, { gapMs: 50, count: LIMITS.count, hostCount: LIMITS.hostCount })
    masterTiming.sessionWaitMs = 60_000
    await close()
  })

  afterAll(() => {
    Object.assign(loginLimits, LIMITS)
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('serves every use when the gateway ends the connection after each session', async () => {
    const host = await gateway('closer', { closeAfterSession: true })
    try {
      const results = []
      for (let at = 0; at < 3; at++) {
        results.push(await host.useOnce())
        await settle(300)
      }
      expect(results).toEqual([true, true, true])
      expect(host.server.logins()).toBe(3)
      expect(host.server.sent()).toBe(3)
    } finally {
      await host.cleanup()
    }
  }, 60_000)

  it('serves every use after the first refused one when the gateway takes one session per connection', async () => {
    const host = await gateway('single', { oneSession: true })
    try {
      expect(await host.useOnce()).toBe(true)
      expect(await use(host.dirs, 'single')).toBe(false)
      const results = []
      for (let at = 0; at < 3; at++) {
        results.push(await host.useOnce())
      }
      expect(results).toEqual([true, true, true])
      expect(host.server.logins()).toBe(4)
    } finally {
      await host.cleanup()
    }
  }, 60_000)

  it('serves a use after the gateway ended an idle connection, and keeps a busy one', async () => {
    const host = await gateway('idler', { idleMs: 800 })
    try {
      expect(await host.useOnce()).toBe(true)
      expect(await host.useOnce()).toBe(true)
      expect(host.server.logins()).toBe(1)
      await settle(1500)
      expect(up(host.dirs, 'idler')).toBe(false)
      expect(await host.useOnce()).toBe(true)
      expect(host.server.logins()).toBe(2)
    } finally {
      await host.cleanup()
    }
  }, 60_000)

  it('logs in again when the master is exiting: its socket is there, but it greets nobody', async () => {
    const host = await gateway('exiting', {})
    const exiting = net.createServer((client) => client.end())
    try {
      expect(await host.useOnce()).toBe(true)
      const socket = masterSocket(host.dirs.mux, 'exiting')
      fs.rmSync(socket)
      await new Promise<void>((resolve) => exiting.listen(socket, resolve))
      expect(up(host.dirs, 'exiting')).toBe(true)
      expect(await host.useOnce()).toBe(true)
      expect(host.server.logins()).toBe(2)
    } finally {
      await host.cleanup()
      exiting.close()
    }
  }, 60_000)

  it('logs in for an agent only when it uses the host', async () => {
    const host = await gateway('unused', {})
    try {
      await settle(1500)
      expect(host.server.attempts).toEqual([])
      expect(up(host.dirs, 'unused')).toBe(false)
    } finally {
      await host.cleanup()
    }
  }, 30_000)

  it('never treats a host as one session per connection from what an agent does, nor lets agent A touch B', async () => {
    const host = await gateway('shared', { noForwards: true })
    try {
      expect(await host.useOnce()).toBe(true)
      await exit(host.dirs, 'shared')
      expect(await host.useOnce()).toBe(true)
      expect(await stdioForward(host.dirs, 'shared')).toBe(false)
      expect(await host.useOnce()).toBe(true)
      expect(await host.useOnce()).toBe(true)
      expect(host.server.logins()).toBe(2)
      expect(await host.useOnce('true', 'b')).toBe(true)
      expect(await host.useOnce('true', 'b')).toBe(true)
      expect(host.server.logins()).toBe(3)
    } finally {
      await host.cleanup()
    }
  }, 60_000)

  it("tells a use the one-session connection is busy instead of stopping the agent's open session", async () => {
    const host = await gateway('busy', { oneSession: true })
    masterTiming.sessionWaitMs = 300
    try {
      expect(await host.useOnce()).toBe(true)
      expect(await use(host.dirs, 'busy')).toBe(false)
      const long = host.useOnce('sleep 2; echo done')
      await settle(1000)
      expect(await host.useOnce()).toBe(false)
      expect(fs.readFileSync(stateFile(host.dirs.mux, 'busy'), 'utf8')).toContain('still busy with another')
      expect(await long).toBe(true)
      expect(await host.useOnce()).toBe(true)
      const ownLearning = [
        await host.useOnce('true', 'b'),
        await host.useOnce('true', 'b'),
        await host.useOnce('true', 'b'),
      ]
      expect(ownLearning).toEqual([true, false, true])
      expect(host.server.logins()).toBe(5)
    } finally {
      await host.cleanup()
    }
  }, 60_000)

  it('holds all agents to the limit for one host together, and says so', async () => {
    const host = await gateway('capped', { closeAfterSession: true })
    Object.assign(loginLimits, { hostCount: 3 })
    try {
      const results = []
      for (const task of ['a', 'b', 'a', 'b']) {
        results.push(await host.useOnce('true', task))
        await settle(300)
      }
      expect(results).toEqual([true, true, true, false])
      expect(host.server.logins()).toBe(3)
      expect(fs.readFileSync(stateFile(host.other.mux, 'capped'), 'utf8')).toContain('for all agents on this host')
    } finally {
      await host.cleanup()
    }
  }, 60_000)

  it("writes the ended master's own last lines to the service log, without the password or the server's words", async () => {
    const lines: string[] = []
    const write = process.stderr.write.bind(process.stderr)
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk, ...rest) => {
      lines.push(String(chunk))
      return write(chunk, ...(rest as []))
    })
    const host = await gateway('ender', { closeAfterSession: true })
    try {
      expect(await host.useOnce('echo hello')).toBe(true)
      await settle(1000)
      const ended = lines.find((line) => line.includes('the master of ender'))
      expect(ended).toMatch(/Its last lines: debug1: channel \d+: new session \| /)
      expect(ended).toMatch(/Received disconnect from 127\.0\.0\.1 port \d+:\d+:/)
      expect(ended).not.toContain('echo hello')
      expect(lines.join('')).not.toContain(CANARY)
    } finally {
      spy.mockRestore()
      await host.cleanup()
    }
  }, 60_000)
})
