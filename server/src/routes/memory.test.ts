import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { defaultMemoryCap, type MemoryCapSettings, type TaskMemoryCap } from '@seti/shared'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { tasks } from '../db.js'
import { effectiveCap, planScope } from '../memory-cap.js'
import { auditEvents } from '../store/audit.js'
import { userApi } from '../test-api.js'

const SIX_GB = defaultMemoryCap(8192)
const GIB = 1024 ** 3
const hostMemory = vi.spyOn(os, 'totalmem').mockReturnValue(8 * GIB)

const TASK = 'memory-cap-task'
const OTHER = 'memory-cap-other'
const app = createApp()
const { sendOk, sendRaw } = userApi(app)

beforeAll(async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-memory-cap-'))
  for (const id of [TASK, OTHER]) {
    await tasks.insert({ id, title: `Agent ${id}`, repo_id: null, cwd, worktree: false, pr_urls: [] })
  }
})

describe('the memory cap settings', () => {
  it('sizes the default to the host until the user saves a cap', async () => {
    hostMemory.mockReturnValue(32 * GIB)
    const larger = { high_mb: 10240, max_mb: 10240, swap_max_mb: 1024 }
    expect(await sendOk<MemoryCapSettings>('GET', '/resources/memory')).toMatchObject({ cap: larger, defaults: larger })
    expect(await effectiveCap(OTHER)).toEqual(larger)
    hostMemory.mockReturnValue(8 * GIB)
    expect((await sendOk<MemoryCapSettings>('GET', '/resources/memory')).cap).toEqual(SIX_GB)
  })

  it('starts at the defaults, saves a new default and audits it', async () => {
    const initial = await sendOk<MemoryCapSettings>('GET', '/resources/memory')
    expect(initial).toEqual({
      cap: { high_mb: 6144, max_mb: 6144, swap_max_mb: 1024 },
      defaults: SIX_GB,
      enforced: false,
      updated_at: null,
    })
    const cap = { high_mb: 3072, max_mb: 5120, swap_max_mb: 512 }
    const saved = await sendOk<MemoryCapSettings>('PUT', '/resources/memory', cap)
    expect(saved.cap).toEqual(cap)
    hostMemory.mockReturnValue(32 * GIB)
    expect((await sendOk<MemoryCapSettings>('GET', '/resources/memory')).cap).toEqual(cap)
    expect(await effectiveCap(OTHER)).toEqual(cap)
    hostMemory.mockReturnValue(8 * GIB)
    expect(saved.updated_at).not.toBeNull()
    expect(await effectiveCap(TASK)).toEqual(cap)
    await auditEvents.settled()
    expect(await auditEvents.latest('system.memory_cap_changed')).toMatchObject({
      actor: 'user',
      summary: 'Set the agent memory cap to 5 GB RAM, soft cap at 3 GB, 512 MB swap',
      detail: { max_mb: 5120, was_max_mb: 6144 },
    })
    await sendOk('PUT', '/resources/memory', SIX_GB)
    await auditEvents.settled()
    expect((await auditEvents.latest('system.memory_cap_changed'))?.summary).toBe(
      'Set the agent memory cap to 6 GB RAM, 1 GB swap',
    )
  })

  it('refuses a cap below 256 MB, a throttle point above the cap and missing fields', async () => {
    for (const body of [
      { high_mb: 128, max_mb: 128, swap_max_mb: 0 },
      { high_mb: 8192, max_mb: 6144, swap_max_mb: 0 },
      { high_mb: 4096, max_mb: 6144, swap_max_mb: -1 },
      { high_mb: 4096.5, max_mb: 6144, swap_max_mb: 0 },
      { max_mb: 6144 },
    ]) {
      expect((await sendRaw('PUT', '/resources/memory', body)).status).toBe(400)
    }
    expect((await sendOk<MemoryCapSettings>('GET', '/resources/memory')).cap).toEqual(SIX_GB)
  })
})

describe('the memory cap of one agent', () => {
  it('overrides the default for that agent only, goes back with null and audits both', async () => {
    const own = { high_mb: 8192, max_mb: 12288, swap_max_mb: 0 }
    const set = await sendOk<TaskMemoryCap>('PUT', `/tasks/${TASK}/memory`, { cap: own })
    expect(set).toEqual({ override: own, effective: own, enforced: false })
    expect(await effectiveCap(OTHER)).toEqual(SIX_GB)
    await auditEvents.settled()
    expect(await auditEvents.latest('task.memory_cap_changed')).toMatchObject({
      subject_id: TASK,
      summary: `Gave task "Agent ${TASK}" a memory cap of its own: 12 GB RAM, soft cap at 8 GB, 0 MB swap`,
    })

    const cleared = await sendOk<TaskMemoryCap>('PUT', `/tasks/${TASK}/memory`, { cap: null })
    expect(cleared).toEqual({ override: null, effective: SIX_GB, enforced: false })
    expect(await sendOk<TaskMemoryCap>('GET', `/tasks/${TASK}/memory`)).toEqual(cleared)
    await auditEvents.settled()
    expect((await auditEvents.latest('task.memory_cap_changed'))?.summary).toBe(
      `Gave task "Agent ${TASK}" the default memory cap`,
    )
  })

  it('refuses a bad cap and an unknown agent, and plans no scope where the host has none', async () => {
    expect((await sendRaw('PUT', `/tasks/${TASK}/memory`, { cap: { high_mb: 1 } })).status).toBe(400)
    expect((await sendRaw('PUT', `/tasks/${TASK}/memory`, {})).status).toBe(400)
    expect((await sendRaw('PUT', '/tasks/no-such-task/memory', { cap: null })).status).toBe(404)
    expect(await planScope(TASK, 'agent')).toBeNull()
  })
})
