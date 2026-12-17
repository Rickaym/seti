import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { loginLimits } from './ssh-master-budget.js'
import { stateFile } from './ssh-master-wake.js'
import { demandSshMaster, masterTiming } from './ssh-masters.js'
import { deleteSshHost } from './ssh.js'
import { mastersHarness, settle } from './test-ssh-masters.js'
import { passwordServer, sshSandboxes, type Gateway } from './test-ssh-server.js'

const CANARY = 'canary-Budget-5e2c'
const available = sshSandboxes()
const LIMITS = { ...loginLimits }
const TIMING = { ...masterTiming }

describe.skipIf(!available)('a password host that takes only so many sessions per connection', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-ssh-budget-')))
  const { pinnedHost, open, use, close } = mastersHarness(root, CANARY)

  async function gateway(alias: string, behaviour: Gateway) {
    const server = await passwordServer(root, `key-${alias}`, CANARY, { gateway: behaviour })
    await pinnedHost(alias, server.port, `key-${alias}`)
    const dirs = { a: await open(`${alias}-a`, alias), b: await open(`${alias}-b`, alias) }
    /** One use as the agent's ssh makes it: ask Seti for a master with room, then run through it. */
    const useOnce = async (task: 'a' | 'b' = 'a') =>
      (await demandSshMaster(`${alias}-${task}`, alias)) && (await use(dirs[task], alias))
    const uses = async (count: number, task: 'a' | 'b' = 'a') => {
      const results: boolean[] = []
      for (let at = 0; at < count; at++) {
        results.push(await useOnce(task))
      }
      return results
    }
    return {
      server,
      dirs,
      useOnce,
      uses,
      cleanup: async () => {
        await server.stop()
        await deleteSshHost(alias)
      },
    }
  }

  beforeAll(() => {
    Object.assign(loginLimits, { gapMs: 50, count: 100, hostCount: 200 })
  })

  afterEach(async () => {
    Object.assign(loginLimits, { gapMs: 50, count: 100, hostCount: 200 })
    Object.assign(masterTiming, TIMING)
    await close()
  })

  afterAll(() => {
    Object.assign(loginLimits, LIMITS)
    fs.rmSync(root, { recursive: true, force: true })
  })

  for (const k of [1, 2, 5]) {
    it(`learns a budget of ${String(k)} from its one dropped use, and no later use fails`, async () => {
      const host = await gateway(`drop${String(k)}`, { dropAtSession: k })
      try {
        const first = await host.uses(k + 1)
        expect(first).toEqual([...Array.from({ length: k }, () => true), false])
        const later = await host.uses(3 * k + 1)
        expect(later.every(Boolean)).toBe(true)
        expect(host.server.logins()).toBe(1 + Math.ceil((3 * k + 1) / k))
      } finally {
        await host.cleanup()
      }
    }, 90_000)
  }

  it("lets the budget lapse, learns it again with one dropped use, and keeps agent A's from B", async () => {
    const host = await gateway('lapse', { dropAtSession: 2 })
    try {
      expect(await host.uses(3)).toEqual([true, true, false])
      expect(await host.uses(4)).toEqual([true, true, true, true])
      expect(await host.uses(3, 'b')).toEqual([true, true, false])
      masterTiming.budgetMs = 200
      expect(await host.uses(2)).toEqual([true, true])
      await settle(400)
      masterTiming.budgetMs = TIMING.budgetMs
      expect(await host.uses(4)).toEqual([false, true, true, true])
    } finally {
      await host.cleanup()
    }
  }, 90_000)

  it('keeps logins to the limits, and says when the next one may start', async () => {
    const host = await gateway('limited', { dropAtSession: 2 })
    Object.assign(loginLimits, { gapMs: 50, count: 3 })
    try {
      expect(await host.uses(3)).toEqual([true, true, false])
      expect(await host.uses(4)).toEqual([true, true, true, true])
      expect(await host.useOnce()).toBe(false)
      expect(host.server.logins()).toBe(3)
      expect(fs.readFileSync(stateFile(host.dirs.a.mux, 'limited'), 'utf8')).toContain(
        'Seti logs in to limited again at',
      )
    } finally {
      await host.cleanup()
    }
  }, 90_000)

  it('cannot be made to log in more than the limit allows by a server that drops connections at random', async () => {
    const host = await gateway('hostile', { randomDrops: true })
    Object.assign(loginLimits, { gapMs: 50, count: 6 })
    try {
      await host.uses(30)
      await host.uses(30, 'b')
      expect(host.server.logins()).toBeLessThanOrEqual(12)
    } finally {
      await host.cleanup()
    }
  }, 120_000)

  it('keeps two uses at once within the budget, and never ends a session that runs', async () => {
    const host = await gateway('race', { dropAtSession: 2 })
    masterTiming.sessionWaitMs = 500
    try {
      expect(await host.uses(3)).toEqual([true, true, false])
      expect(await demandSshMaster('race-a', 'race')).toBe(true)
      const long = use(host.dirs.a, 'race', 'sleep 2')
      await settle(800)
      const both = await Promise.all([demandSshMaster('race-a', 'race'), demandSshMaster('race-a', 'race')])
      expect(both).toEqual([true, false])
      expect(await use(host.dirs.a, 'race')).toBe(true)
      expect(await long).toBe(true)
      expect(host.server.logins()).toBe(2)
    } finally {
      await host.cleanup()
    }
  }, 90_000)

  it('waits for a use told ready to run before it retires the master that use was told about', async () => {
    const host = await gateway('retire', { dropAtSession: 1 })
    try {
      expect(await host.uses(2)).toEqual([true, false])
      expect(await demandSshMaster('retire-a', 'retire')).toBe(true)
      const next = demandSshMaster('retire-a', 'retire')
      await settle(300)
      expect(await use(host.dirs.a, 'retire')).toBe(true)
      expect(await next).toBe(true)
      expect(await use(host.dirs.a, 'retire')).toBe(true)
      expect(host.server.logins()).toBe(3)
    } finally {
      await host.cleanup()
    }
  }, 90_000)

  it('backs off after three logins in a row that the server ends at once, and says until when', async () => {
    const host = await gateway('curt', { idleMs: 50 })
    try {
      for (let at = 0; at < 3; at++) {
        await demandSshMaster('curt-a', 'curt')
        await settle(400)
      }
      expect(host.server.logins()).toBe(3)
      expect(await demandSshMaster('curt-a', 'curt')).toBe(false)
      expect(host.server.logins()).toBe(3)
      expect(fs.readFileSync(stateFile(host.dirs.a.mux, 'curt'), 'utf8')).toMatch(
        /Seti waits until \d\d:\d\d:\d\d UTC before it logs in to curt again/,
      )
    } finally {
      await host.cleanup()
    }
  }, 90_000)
})
