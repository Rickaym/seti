import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DiskWatch } from '@seti/shared'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { probeDocker, type DockerProbe } from './docker-engine.js'
import { dockerBytesOn, dockerUsage, pruneDocker } from './docker-usage.js'
import { auditEvents } from './store/audit.js'
import { startFakeDaemon, type FakeDaemon } from './test-docker-daemon.js'

let root = ''
let daemon: FakeDaemon

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-docker-root-'))
  daemon = await startFakeDaemon(root)
})

afterEach(async () => {
  await daemon.close()
  fs.rmSync(root, { recursive: true, force: true })
})

const disk = (dir: string): DiskWatch => ({
  path: dir,
  holds: ['work'],
  total_bytes: 100_000,
  free_bytes: 50_000,
  loss_per_day: null,
  days_left: null,
  level: 'ok',
})

async function probe(): Promise<DockerProbe> {
  const read = await probeDocker(daemon.socket, 5000)
  if (read === null) {
    throw new Error('the fake daemon did not answer')
  }
  return read
}

describe('dockerUsage', () => {
  it("puts Docker's use on the disk row of its data root, with what a prune frees", async () => {
    const usage = await dockerUsage([disk(root)], await probe())
    expect(usage).toMatchObject({
      total_bytes: 16_150,
      prunable_bytes: 12_000,
      root_dir: root,
      disk_path: root,
      unused_image_count: 2,
    })
    expect(usage?.unused_images).toEqual([
      { name: 'bbb222bbb222', bytes: 4000, built_here: true },
      { name: 'cache:7', bytes: 2000, built_here: false },
    ])
  })

  it('names no row when the data root is on a disk Seti does not watch', async () => {
    const elsewhere = { ...(await probe()), root_dev: -1 }
    expect((await dockerUsage([disk(root)], elsewhere))?.disk_path).toBeNull()
    expect(dockerBytesOn(fs.statSync(root).dev, elsewhere)).toBeUndefined()
  })

  it('is null without a daemon', async () => {
    expect(await dockerUsage([disk(root)], null)).toBeNull()
  })
})

describe('pruneDocker', () => {
  it('removes only unused images and build cache, never volumes or containers, and audits it', async () => {
    const remeasured: string[] = []
    const remeasure = async (socket: string) => {
      remeasured.push(socket)
      return Promise.resolve()
    }
    expect(await pruneDocker(daemon.socket, remeasure)).toEqual({ images_deleted: 2, freed_bytes: 11_000 })
    const posts = daemon.calls.filter((call) => call.method === 'POST').map((call) => decodeURIComponent(call.url))
    expect(posts).toEqual(['/images/prune?filters={"dangling":["false"]}', '/build/prune?all=true'])
    const event = await auditEvents.latest('system.docker_pruned')
    expect(event?.detail).toEqual({ images_deleted: 2, freed_bytes: 11_000 })
    expect(remeasured).toEqual([daemon.socket])
  })

  it('refuses when Seti reads no daemon', async () => {
    await expect(pruneDocker(null)).rejects.toThrow('Seti reads no Docker daemon')
  })
})
