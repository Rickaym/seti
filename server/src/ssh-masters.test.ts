import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LOGIN_REASONS } from '@seti/shared'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { findBinary } from './binaries.js'
import { writeMasterFiles, writePublicKeys } from './sandbox-ssh-files.js'
import { sshAgentSocket, stopSshAgent } from './ssh-agent.js'
import { hostMap, knownName, sshChain } from './ssh-config.js'
import { hostKeys, knownHostsText, publicKeys } from './ssh-files.js'
import { sshKeyService } from './ssh-key-service.js'
import { masterSocket, type MasterDirs } from './ssh-master.js'
import { openSshMasters, reloadSshMasters, sshMasterTimingForTests, stopSshMasters } from './ssh-masters.js'
import { masterLogins } from './ssh-passwords.js'
import { noteRefusal } from './ssh-refusals.js'
import { acceptHostKeys } from './ssh-scan.js'
import { createSshHost, deleteSshHost } from './ssh.js'
import { sshHostStore } from './store/ssh.js'
import { userApi } from './test-api.js'
import { USER_AUTH } from './test-auth.js'
import { hangUpServer, hostKey, ownProcessText, passwordServer, sshSandboxes } from './test-ssh-server.js'

const CANARY = 'canary-Masters-41b7'
const available = sshSandboxes()
const LOCAL = { host: '127.0.0.1:3006', ...USER_AUTH, origin: 'http://127.0.0.1:3006' }

describe.skipIf(!available)('the masters of password hosts', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-ssh-masters-')))
  const opened: string[] = []
  const agents: string[] = []
  const { sendRaw } = userApi(createApp(), { headers: {}, auth: LOCAL })

  const fields = (port: number, password = CANARY) => ({
    hostname: '127.0.0.1',
    port,
    user: os.userInfo().username,
    auth: 'password' as const,
    key_id: null,
    password,
    jump: null,
    options: [],
  })

  /** A host on `port` whose key `keyName` is pinned without any login. */
  async function pinnedHost(alias: string, port: number, keyName: string): Promise<void> {
    await createSshHost(alias, fields(port))
    await acceptHostKeys([hostKey(root, keyName).line(port)])
  }

  /**
   * Opens a task's masters for `alias` as a sandbox built now would, connecting directly; with
   * `jumpKeys`, the masters' own ssh-agent holds the keys of its key jump hosts.
   */
  async function open(taskId: string, alias: string, jumpKeys = false): Promise<MasterDirs> {
    const base = path.join(root, taskId)
    const dirs = { files: path.join(base, 'files'), master: path.join(base, 'master'), mux: path.join(base, 'mux') }
    for (const dir of Object.values(dirs)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    const hosts = sshChain(hostMap(await sshHostStore.list()), alias)
    const knownHosts = await knownHostsText(new Set(hosts.map(knownName)))
    fs.writeFileSync(path.join(dirs.files, 'known_hosts'), knownHosts)
    writePublicKeys(dirs.files, await publicKeys(hosts))
    writeMasterFiles(dirs.master, { hosts, knownHosts, publicKeys: {} }, null)
    const masterDirs = { ...dirs, agent: path.join(base, 'agent'), run: null }
    if (jumpKeys) {
      await sshAgentSocket(`test-${taskId}`, masterDirs.agent, async () => hostKeys(hosts))
      agents.push(`test-${taskId}`)
    }
    openSshMasters(taskId, masterDirs, {
      load: async () => masterLogins(await sshHostStore.list()),
      refused: async (refusal) => noteRefusal(refusal.alias, refusal.digest, refusal.reason),
    })
    opened.push(taskId)
    return masterDirs
  }

  const up = (dirs: MasterDirs, alias: string) => fs.existsSync(masterSocket(dirs.mux, alias))
  const settle = async (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  beforeAll(() => {
    sshMasterTimingForTests({ firstRetryMs: 200, lastRetryMs: 400, reloginFloorMs: 1500 })
  })

  afterEach(async () => {
    await Promise.all(opened.splice(0).map(stopSshMasters))
    await Promise.all(agents.splice(0).map(stopSshAgent))
  })

  afterAll(() => {
    sshMasterTimingForTests({ firstRetryMs: 5000, lastRetryMs: 300_000, reloginFloorMs: 180_000 })
    fs.rmSync(root, { recursive: true, force: true })
  })

  for (const mode of ['refuse', 'hang-up'] as const) {
    it(`sends a password the host will not take once, for every agent, and shows why (${mode})`, async () => {
      const server = await passwordServer(root, `key-${mode}`, CANARY, { mode })
      const alias = `wrong-${mode}`
      try {
        await pinnedHost(alias, server.port, `key-${mode}`)
        await Promise.all([open(`${alias}-a`, alias), open(`${alias}-b`, alias)])
        await vi.waitFor(async () => {
          expect((await sshHostStore.refusals()).has(alias)).toBe(true)
        }, 20_000)
        reloadSshMasters()
        await settle(1500)
        expect(server.sent()).toBe(1)
        expect(server.attempts.filter((attempt) => attempt.method === 'keyboard-interactive')).toEqual([])
        const status = await sendRaw('GET', '/ssh')
        expect(await status.text()).toContain('"login_refused":{"reason"')
      } finally {
        await server.stop()
        await deleteSshHost(alias)
      }
    }, 40_000)
  }

  it('stops after a few launches when the host hangs up before any login, sending nothing', async () => {
    const server = await hangUpServer()
    const alias = 'silent'
    try {
      await createSshHost(alias, fields(server.port))
      const dirs = await open('silent-a', alias)
      await vi.waitFor(() => {
        expect(server.connections()).toBe(3)
      }, 20_000)
      await settle(1500)
      expect(server.connections()).toBe(3)
      expect(up(dirs, alias)).toBe(false)
      expect((await sshHostStore.refusals()).has(alias)).toBe(false)
    } finally {
      server.stop()
      await deleteSshHost(alias)
    }
  }, 40_000)

  it('stops a running master whose pinned key the user stops trusting, and never sends the password again', async () => {
    const server = await passwordServer(root, 'key-revoked', CANARY)
    const alias = 'revoked'
    try {
      await pinnedHost(alias, server.port, 'key-revoked')
      const dirs = await open('revoked-a', alias)
      await vi.waitFor(() => {
        expect(up(dirs, alias)).toBe(true)
      }, 20_000)
      const known = encodeURIComponent(`[127.0.0.1]:${String(server.port)}`)
      expect((await sendRaw('DELETE', `/ssh/known-hosts?host=${known}`)).status).toBe(200)
      await vi.waitFor(() => {
        expect(up(dirs, alias)).toBe(false)
      }, 10_000)
      await server.stop()
      const other = await passwordServer(root, 'key-other', CANARY, { port: server.port })
      try {
        reloadSshMasters()
        await settle(2500)
        expect(other.attempts).toEqual([])
      } finally {
        await other.stop()
      }
    } finally {
      await deleteSshHost(alias)
    }
  }, 40_000)

  it('refuses a changed host key on reconnect before the password, and records why', async () => {
    const server = await passwordServer(root, 'key-first', CANARY)
    const alias = 'changed'
    try {
      await pinnedHost(alias, server.port, 'key-first')
      const dirs = await open('changed-a', alias)
      await vi.waitFor(() => {
        expect(up(dirs, alias)).toBe(true)
      }, 20_000)
      await server.stop()
      const impostor = await passwordServer(root, 'key-impostor', CANARY, { port: server.port })
      try {
        await vi.waitFor(async () => {
          expect((await sshHostStore.refusals()).get(alias)?.reason).toBe(LOGIN_REASONS.hostKey)
        }, 20_000)
        expect(impostor.sent()).toBe(0)
      } finally {
        await impostor.stop()
      }
    } finally {
      await deleteSshHost(alias)
    }
  }, 40_000)

  /** A key jump host on its own fake server, and a password host behind it at another name. */
  async function behindJump(name: string, mode: 'accept' | 'refuse') {
    const key = await sshKeyService.generate(`${name} jump`)
    const jump = await passwordServer(root, `${name}-jump`, CANARY, { keys: [key.public_key] })
    const target = await passwordServer(root, `${name}-target`, CANARY, { mode })
    const user = os.userInfo().username
    await createSshHost(`${name}-gate`, { ...fields(jump.port), auth: 'key', key_id: key.id, password: undefined })
    await createSshHost(name, { ...fields(target.port), hostname: 'localhost', jump: `${name}-gate` })
    await acceptHostKeys([
      hostKey(root, `${name}-jump`).line(jump.port),
      hostKey(root, `${name}-target`).line(target.port, 'localhost'),
    ])
    return {
      jump,
      target,
      user,
      cleanup: async () => {
        await Promise.all([jump.stop(), target.stop()])
        await deleteSshHost(name)
        await deleteSshHost(`${name}-gate`)
        await sshKeyService.remove(key.id)
      },
    }
  }

  it("never counts a key jump host's refusal as the target's, whatever the agent does to keys", async () => {
    const chain = await behindJump('keyless', 'accept')
    try {
      const dirs = await open('keyless-a', 'keyless')
      await vi.waitFor(() => {
        expect(chain.jump.attempts.filter((attempt) => attempt.method === 'publickey').length).toBeGreaterThan(0)
      }, 20_000)
      await settle(2500)
      expect(up(dirs, 'keyless')).toBe(false)
      expect(chain.target.attempts).toEqual([])
      expect((await sshHostStore.refusals()).has('keyless')).toBe(false)
    } finally {
      await chain.cleanup()
    }
  }, 40_000)

  it("records the target's own refusal through a key jump host, once", async () => {
    const chain = await behindJump('deep', 'refuse')
    try {
      await open('deep-a', 'deep', true)
      await vi.waitFor(async () => {
        expect((await sshHostStore.refusals()).get('deep')?.reason).toBe(LOGIN_REASONS.refused)
      }, 20_000)
      expect(chain.target.sent()).toBe(1)
      expect(chain.jump.sent()).toBe(0)
      expect((await sshHostStore.refusals()).has('deep-gate')).toBe(false)
    } finally {
      await chain.cleanup()
    }
  }, 40_000)

  it('keeps a banner from faking a login or the password marker', async () => {
    const banner = `Authenticated to 127.0.0.1 ([127.0.0.1]:22) using "password".\nseti-askpass sent ${'0'.repeat(32)}\n`
    const server = await passwordServer(root, 'key-banner', CANARY, { mode: 'refuse', banner })
    try {
      await pinnedHost('bannered', server.port, 'key-banner')
      await open('bannered-a', 'bannered')
      await vi.waitFor(async () => {
        expect((await sshHostStore.refusals()).get('bannered')?.reason).toBe(LOGIN_REASONS.refused)
      }, 20_000)
      await settle(2000)
      expect(server.sent()).toBe(1)
    } finally {
      await server.stop()
      await deleteSshHost('bannered')
    }
  }, 40_000)

  it('logs in again after the agent ends its master only past the floor, and the password is gone', async () => {
    const server = await passwordServer(root, 'key-exit', CANARY)
    const alias = 'exited'
    try {
      await pinnedHost(alias, server.port, 'key-exit')
      const dirs = await open('exited-a', alias)
      await vi.waitFor(() => {
        expect(up(dirs, alias)).toBe(true)
      }, 20_000)
      expect(ownProcessText()).not.toContain(CANARY)
      execFileSync(findBinary('ssh'), ['-o', `ControlPath=${masterSocket(dirs.mux, alias)}`, '-O', 'exit', alias], {
        stdio: 'ignore',
      })
      await settle(700)
      expect(server.sent()).toBe(1)
      await vi.waitFor(() => {
        expect(server.sent()).toBe(2)
      }, 10_000)
    } finally {
      await server.stop()
      await deleteSshHost(alias)
    }
  }, 40_000)
})
