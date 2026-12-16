import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sql } from '../db.js'
import { auditEvents } from '../store/audit.js'
import { cloneSweep } from '../store/clone-sweep.js'
import { startFakeDaemon, type FakeDaemon } from '../test-docker-daemon.js'
import { pruneDockerWeekly } from './docker-prune.js'
import { DAY_MS } from './uses.js'

let root = ''
let daemon: FakeDaemon

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-docker-weekly-'))
  daemon = await startFakeDaemon(root)
  await sql`DELETE FROM clone_sweep_result WHERE path = 'docker'`
})

afterEach(async () => {
  await daemon.close()
  fs.rmSync(root, { recursive: true, force: true })
})

const posts = () => daemon.calls.filter((call) => call.method === 'POST').map((call) => decodeURIComponent(call.url))

describe("the nightly clean's weekly Docker prune", () => {
  it('prunes only unused images and build cache, records what it freed and audits it as the system', async () => {
    const at = Date.now()
    expect(await pruneDockerWeekly('2026-12-01', at, daemon.socket)).toBe(11_000)

    expect(posts()).toEqual(['/images/prune?filters={"dangling":["false"]}', '/build/prune?all=true'])
    expect(await cloneSweep.lastDockerPrune()).toMatchObject({ freed_bytes: 11_000 })
    expect((await cloneSweep.freedSince(new Date(at - 60_000).toISOString())).get(null)).toBe(11_000)
    const event = await auditEvents.latest('system.docker_pruned')
    expect(event).toMatchObject({ actor: 'system' })
    expect(event?.detail).toMatchObject({ freed_bytes: 11_000, night: '2026-12-01' })
  })

  it('prunes once a week, not every night', async () => {
    const at = Date.now()
    await pruneDockerWeekly('2026-12-01', at, daemon.socket)
    expect(await pruneDockerWeekly('2026-12-02', at + DAY_MS, daemon.socket)).toBeNull()
    expect(await pruneDockerWeekly('2026-12-07', at + 6 * DAY_MS, daemon.socket)).toBeNull()
    expect(posts()).toHaveLength(2)

    expect(await pruneDockerWeekly('2026-12-08', at + 7 * DAY_MS, daemon.socket)).toBe(11_000)
    expect(posts()).toHaveLength(4)
  })

  it('does nothing without a daemon, and records nothing when the daemon does not answer', async () => {
    expect(await pruneDockerWeekly('2026-12-01', Date.now(), null)).toBeNull()
    await daemon.close()
    expect(await pruneDockerWeekly('2026-12-01', Date.now(), daemon.socket)).toBeNull()
    expect(await cloneSweep.lastDockerPrune()).toBeNull()
  })
})
