import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DiskWatch } from '@seti/shared'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { probeDocker, type DockerProbe } from './docker-engine.js'
import { dockerUnusedNow, pruneListed } from './docker-prune.js'
import { dockerBytesOn, dockerUsage } from './docker-usage.js'
import { auditEvents } from './store/audit.js'
import { DF_SAMPLE, startFakeDaemon, type FakeDaemon } from './test-docker-daemon.js'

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
      unused_built_here_count: 1,
    })
    expect(usage?.unused_images).toEqual([
      { id: 'sha256:bbb222bbb222bbb', name: 'bbb222bbb222', bytes: 4000, built_here: true },
      { id: 'sha256:ccc333', name: 'cache:7', bytes: 2000, built_here: false },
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

describe('pruneListed', () => {
  const remeasure = async () => Promise.resolve()
  const deletes = () =>
    daemon.calls.filter((call) => call.method === 'DELETE').map((call) => decodeURIComponent(call.url))

  it('lists unused images fresh, and removes only those listed, by each tag, with the build cache', async () => {
    const listed = await dockerUnusedNow(daemon.socket)
    expect(listed.images.map((image) => image.name)).toEqual(['bbb222bbb222', 'cache:7'])
    expect(listed.built_here_count).toBe(1)

    const result = await pruneListed(['sha256:ccc333'], daemon.socket, remeasure)

    expect(result).toEqual({ images_deleted: 1, freed_bytes: 2000 + 5000, skipped: [] })
    expect(deletes()).toEqual(['/images/cache:7'])
    const posts = daemon.calls.filter((call) => call.method === 'POST').map((call) => call.url)
    expect(posts).toEqual(['/build/prune?all=true'])
    expect((await auditEvents.latest('system.docker_pruned'))?.detail).toMatchObject({
      images_deleted: 1,
      images: ['cache:7'],
    })
  })

  it('leaves a listed image that a container started using since, and says so', async () => {
    const listed = await dockerUnusedNow(daemon.socket)
    const images = DF_SAMPLE.Images.map((image) => (image.Id === 'sha256:ccc333' ? { ...image, Containers: 1 } : image))
    daemon.setDiskUse({ ...DF_SAMPLE, Images: images })
    daemon.inUse.add('sha256:bbb222bbb222bbb')

    const result = await pruneListed(
      listed.images.map((image) => image.id),
      daemon.socket,
      remeasure,
    )

    expect(result.images_deleted).toBe(0)
    expect(result.skipped).toEqual([
      { name: 'bbb222bbb222', why: 'a container uses it now' },
      { name: 'ccc333', why: 'a container uses it now, or it is gone' },
    ])
    expect(deletes()).toEqual(['/images/sha256:bbb222bbb222bbb'])
  })

  it('names a pulled image by the tag its registry knows, even under a local alias', async () => {
    const pulled = {
      Id: 'sha256:ddd444',
      Containers: 0,
      Size: 900,
      SharedSize: 0,
      RepoTags: ['my-db:latest', 'postgres:16'],
      RepoDigests: ['postgres@sha256:16'],
    }
    const alias = { ...pulled, RepoTags: ['my-db:latest'], RepoDigests: [] }
    daemon.setDiskUse({ ...DF_SAMPLE, Images: [alias, pulled] })
    const listed = await dockerUnusedNow(daemon.socket)
    expect(listed.images).toEqual([{ id: 'sha256:ddd444', name: 'postgres:16', bytes: 900, built_here: false }])
    expect(listed.built_here_count).toBe(0)
  })

  it('refuses when Seti reads no daemon', async () => {
    await expect(pruneListed([], null)).rejects.toThrow('Seti reads no Docker daemon')
  })
})
