import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { tasks } from '../db.js'
import { collectDockerSlices } from '../docker-switch.js'
import { endEngine } from './engine.js'
import { claimSlice, heldSlice, sliceHolders } from './slices.js'

const host = { newuidmap: '/usr/bin/newuidmap', newgidmap: '/usr/bin/newgidmap', uids: [100000], gids: [100000] }

vi.mock('./prereqs.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  engineHost: () => ({ missing: null, host }),
}))
vi.mock('./range.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  repairOwnership: async () => Promise.reject(new Error('a container left a folder the walk cannot enter')),
  removeInRange: async () => Promise.resolve(),
}))

async function agent(docker: boolean): Promise<string> {
  const id = randomUUID()
  await tasks.insert({ id, title: `Agent ${id.slice(0, 4)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await tasks.setDocker(id, docker)
  return id
}

describe("an agent's id slice", () => {
  it('is freed when Docker ends even if the clean-up fails, and says what stayed', async () => {
    claimSlice(host, { id: 'stuck', title: 'Stuck' }, ['/work/stuck'])
    const gone = { state: '/nonexistent/sandbox', home: '/nonexistent/sandbox/home', tmp: '/nonexistent/sandbox/tmp' }
    expect(await endEngine('stuck', gone)).toContain('a container left a folder')
    expect(heldSlice(host, 'stuck')).toBeNull()
    expect(sliceHolders(host, 'next')).toEqual([])
  })

  it('is collected as Seti starts once its agent is gone or switched off, and kept while Docker is on', async () => {
    const on = await agent(true)
    claimSlice(host, { id: on, title: 'On' }, [])
    await collectDockerSlices()
    expect(heldSlice(host, on)).not.toBeNull()
    await tasks.setDocker(on, false)
    await collectDockerSlices()
    expect(heldSlice(host, on)).toBeNull()
    claimSlice(host, { id: 'deleted-agent', title: 'Deleted' }, [])
    await collectDockerSlices()
    expect(heldSlice(host, 'deleted-agent')).toBeNull()
  })
})
