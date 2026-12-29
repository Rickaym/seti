import type { WorkerBudget } from '@seti/shared'
import { beforeAll, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { withinDelegateLimits } from '../crew/delegate-limits.js'
import { tasks, sql } from '../db.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'

const { sendOk, sendRaw } = userApi(createApp())
const globalPath = '/resources/worker-budget'
const localPath = '/tasks/lead/worker-budget'
const start = async () => withinDelegateLimits('lead', async () => Promise.resolve('started'))

beforeAll(async () => {
  for (const id of ['lead', 'other', 'worker']) {
    await tasks.insert({
      id,
      title: id,
      repo_id: null,
      cwd: '/tmp',
      worktree: false,
      pr_urls: [],
      workers: true,
      seti_control: 'full',
      delegated_by: id === 'worker' ? 'lead' : null,
    })
  }
  await sql`UPDATE task SET created_at='2020-01-01T00:00:00.000Z' WHERE id='worker'`
  await sql`UPDATE task SET cost_usd=12.43 WHERE id='worker'`
})

it('applies overrides and resets at the next start without erasing charges', async () => {
  expect(await sendOk<WorkerBudget>('GET', localPath)).toMatchObject({
    effective: 10,
    override: null,
    spent_usd: 12.43,
  })
  await expect(start()).rejects.toThrow('have cost $10')
  await sendOk('PUT', localPath, { cap: 25.5 })
  await sendOk('PUT', globalPath, { cap: 12.43 })
  expect(await sendOk<WorkerBudget>('GET', '/tasks/other/worker-budget')).toMatchObject({
    effective: 12.43,
    spent_usd: 0,
  })
  expect(await sendOk<WorkerBudget>('GET', localPath)).toMatchObject({ effective: 25.5, default_usd: 12.43 })
  await expect(start()).resolves.toBe('started')
  expect(await sendOk<WorkerBudget>('PUT', localPath, { cap: null })).toMatchObject({
    effective: 12.43,
    spent_usd: 12.43,
  })
  await expect(start()).rejects.toThrow('have cost $12.43')
  await sendOk('PUT', globalPath, { cap: null })
  await expect(start()).rejects.toThrow('have cost $10')
})

it.each([globalPath, localPath])('protects and validates %s', async (path) => {
  expect((await sendRaw('PUT', path, { cap: 50 }, EA_AUTH)).status).toBe(403)
  for (const cap of [0, -1, 1.123, '50', undefined, 1000000000]) {
    expect((await sendRaw('PUT', path, { cap })).status).toBe(400)
  }
})
