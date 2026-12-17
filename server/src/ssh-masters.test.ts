import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LOGIN_REASONS } from '@seti/shared'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { sshKeyService } from './ssh-key-service.js'
import { loginLimits } from './ssh-master-budget.js'
import { stateFile } from './ssh-master-wake.js'
import { demandSshMaster, reloadSshMasters } from './ssh-masters.js'
import { acceptHostKeys } from './ssh-scan.js'
import { createSshHost, deleteSshHost } from './ssh.js'
import { sshHostStore } from './store/ssh.js'
import { userApi } from './test-api.js'
import { USER_AUTH } from './test-auth.js'
import { mastersHarness, settle } from './test-ssh-masters.js'
import { hangUpServer, hostKey, ownProcessText, passwordServer, sshSandboxes } from './test-ssh-server.js'

const CANARY = 'canary-Masters-41b7'
const available = sshSandboxes()
const LOCAL = { host: '127.0.0.1:3006', ...USER_AUTH, origin: 'http://127.0.0.1:3006' }
const LIMITS = { ...loginLimits }

describe.skipIf(!available)('the masters of password hosts', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-ssh-masters-')))
  const { sendRaw } = userApi(createApp(), { headers: {}, auth: LOCAL })
  const { fields, pinnedHost, open, use, exit, up, close } = mastersHarness(root, CANARY)

  beforeAll(() => {
    Object.assign(loginLimits, { gapMs: 50 })
  })

  afterEach(async () => {
    Object.assign(loginLimits, { gapMs: 50, count: LIMITS.count, windowMs: LIMITS.windowMs })
    await close()
  })

  afterAll(() => {
    Object.assign(loginLimits, LIMITS)
    fs.rmSync(root, { recursive: true, force: true })
  })

  for (const mode of ['refuse', 'hang-up'] as const) {
    it(`sends a password the host will not take once, for every agent, and shows why (${mode})`, async () => {
      const server = await passwordServer(root, `key-${mode}`, CANARY, { mode })
      const alias = `wrong-${mode}`
      try {
        await pinnedHost(alias, server.port, `key-${mode}`)
        await Promise.all([open(`${alias}-a`, alias), open(`${alias}-b`, alias)])
        const served = await Promise.all([demandSshMaster(`${alias}-a`, alias), demandSshMaster(`${alias}-b`, alias)])
        expect(served).toEqual([false, false])
        expect((await sshHostStore.refusals()).has(alias)).toBe(true)
        reloadSshMasters()
        expect(await demandSshMaster(`${alias}-a`, alias)).toBe(false)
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
      for (let attempt = 0; attempt < 5; attempt++) {
        expect(await demandSshMaster('silent-a', alias)).toBe(false)
        await settle(60)
      }
      expect(server.connections()).toBe(3)
      expect(up(dirs, alias)).toBe(false)
      expect(fs.readFileSync(stateFile(dirs.mux, alias), 'utf8')).toContain('Seti will not log in to silent')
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
      expect(await demandSshMaster('revoked-a', alias)).toBe(true)
      const known = encodeURIComponent(`[127.0.0.1]:${String(server.port)}`)
      expect((await sendRaw('DELETE', `/ssh/known-hosts?host=${known}`)).status).toBe(200)
      await settle(1500)
      expect(up(dirs, alias)).toBe(false)
      await server.stop()
      const other = await passwordServer(root, 'key-other', CANARY, { port: server.port })
      try {
        expect(await demandSshMaster('revoked-a', alias)).toBe(false)
        expect(other.attempts).toEqual([])
      } finally {
        await other.stop()
      }
    } finally {
      await deleteSshHost(alias)
    }
  }, 40_000)

  it('refuses a changed host key on the next login before the password, and records why', async () => {
    const server = await passwordServer(root, 'key-first', CANARY)
    const alias = 'changed'
    try {
      await pinnedHost(alias, server.port, 'key-first')
      await open('changed-a', alias)
      expect(await demandSshMaster('changed-a', alias)).toBe(true)
      await server.stop()
      const impostor = await passwordServer(root, 'key-impostor', CANARY, { port: server.port })
      try {
        await settle(500)
        expect(await demandSshMaster('changed-a', alias)).toBe(false)
        expect((await sshHostStore.refusals()).get(alias)?.reason).toBe(LOGIN_REASONS.hostKey)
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

  it("never counts a key jump host's refusal as the target's", async () => {
    const chain = await behindJump('keyless', 'accept')
    try {
      const dirs = await open('keyless-a', 'keyless')
      for (let attempt = 0; attempt < 3; attempt++) {
        expect(await demandSshMaster('keyless-a', 'keyless')).toBe(false)
        await settle(60)
      }
      expect(chain.jump.attempts.filter((attempt) => attempt.method === 'publickey').length).toBeGreaterThan(0)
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
      expect(await demandSshMaster('deep-a', 'deep')).toBe(false)
      expect((await sshHostStore.refusals()).get('deep')?.reason).toBe(LOGIN_REASONS.refused)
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
      expect(await demandSshMaster('bannered-a', 'bannered')).toBe(false)
      expect((await sshHostStore.refusals()).get('bannered')?.reason).toBe(LOGIN_REASONS.refused)
      expect(await demandSshMaster('bannered-a', 'bannered')).toBe(false)
      expect(server.sent()).toBe(1)
    } finally {
      await server.stop()
      await deleteSshHost('bannered')
    }
  }, 40_000)

  it('keeps an agent that ends its master to the login limit, and the password gone', async () => {
    const server = await passwordServer(root, 'key-exit', CANARY)
    const alias = 'exited'
    Object.assign(loginLimits, { gapMs: 1000, count: 2, windowMs: 60_000 })
    try {
      await pinnedHost(alias, server.port, 'key-exit')
      const dirs = await open('exited-a', alias)
      expect(await demandSshMaster('exited-a', alias)).toBe(true)
      expect(ownProcessText()).not.toContain(CANARY)
      await exit(dirs, alias)
      await settle(200)
      expect(await demandSshMaster('exited-a', alias)).toBe(false)
      expect(fs.readFileSync(stateFile(dirs.mux, alias), 'utf8')).toContain('Seti logs in to exited again at')
      await settle(1000)
      expect(await demandSshMaster('exited-a', alias)).toBe(true)
      await exit(dirs, alias)
      await settle(1100)
      expect(await demandSshMaster('exited-a', alias)).toBe(false)
      expect(server.sent()).toBe(2)
      expect(await use(dirs, alias)).toBe(false)
    } finally {
      await server.stop()
      await deleteSshHost(alias)
    }
  }, 40_000)
})
