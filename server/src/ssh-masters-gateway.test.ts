import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { loginLimits } from './ssh-master-budget.js'
import { demandSshMaster } from './ssh-masters.js'
import { deleteSshHost } from './ssh.js'
import { mastersHarness, settle } from './test-ssh-masters.js'
import { passwordServer, sshSandboxes, type Gateway } from './test-ssh-server.js'

const CANARY = 'canary-Gateway-93d1'
const available = sshSandboxes()
const LIMITS = { ...loginLimits }

describe.skipIf(!available)('a password host behind a managed gateway', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-ssh-gateway-')))
  const { pinnedHost, open, use, up, close } = mastersHarness(root, CANARY)

  /** A gateway host the task's masters log in to on demand, as each use of the agent asks. */
  async function gateway(alias: string, behaviour: Gateway) {
    const server = await passwordServer(root, `key-${alias}`, CANARY, { gateway: behaviour })
    await pinnedHost(alias, server.port, `key-${alias}`)
    const dirs = await open(`${alias}-a`, alias)
    /** One use as the agent's ssh makes it: ask Seti for the master, then run through it. */
    const useOnce = async () => (await demandSshMaster(`${alias}-a`, alias)) && (await use(dirs, alias))
    return {
      server,
      dirs,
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
})
