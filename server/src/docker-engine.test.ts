import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { dockerParts, dockerSocket, probeDocker } from './docker-engine.js'
import { DF_SAMPLE, startFakeDaemon } from './test-docker-daemon.js'

describe('dockerSocket', () => {
  it('reads SETI_DOCKER_SOCKET, then a unix DOCKER_HOST, then the usual socket; never a TCP host', () => {
    expect(dockerSocket({ SETI_DOCKER_SOCKET: 'off', DOCKER_HOST: 'unix:///run/d.sock' })).toBeNull()
    expect(dockerSocket({ SETI_DOCKER_SOCKET: '/srv/d.sock' })).toBe('/srv/d.sock')
    expect(dockerSocket({ DOCKER_HOST: 'unix:///run/user/1000/docker.sock' })).toBe('/run/user/1000/docker.sock')
    expect(dockerSocket({ DOCKER_HOST: 'tcp://10.0.0.2:2375' })).toBeNull()
    expect(dockerSocket({})).toBe('/var/run/docker.sock')
  })
})

describe('dockerParts', () => {
  it('counts what `docker system df` counts, with what pruning the unused would free', () => {
    expect(dockerParts(DF_SAMPLE)).toEqual({
      images: { count: 3, bytes: 9000, reclaimable_bytes: 7000 },
      containers: { count: 2, bytes: 150, reclaimable_bytes: 50 },
      volumes: { count: 2, bytes: 1000, reclaimable_bytes: 300 },
      build_cache: { count: 2, bytes: 6000, reclaimable_bytes: 5000 },
    })
  })

  it('reads an answer it does not understand as nothing', () => {
    const none = { count: 0, bytes: 0, reclaimable_bytes: 0 }
    expect(dockerParts('not json')).toEqual({ images: none, containers: none, volumes: none, build_cache: none })
  })
})

describe('probeDocker', () => {
  it('reads the data root and its disk use from the daemon', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-docker-root-'))
    const daemon = await startFakeDaemon(root)
    try {
      const probe = await probeDocker(daemon.socket, 5000)
      expect(probe).toMatchObject({ root_dir: root, root_dev: fs.statSync(root).dev })
      expect(probe?.parts.build_cache.reclaimable_bytes).toBe(5000)
      expect(daemon.calls.map((call) => `${call.method} ${call.url}`)).toEqual(['GET /info', 'GET /system/df'])
    } finally {
      await daemon.close()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('finds no daemon where no socket answers', async () => {
    expect(await probeDocker(path.join(os.tmpdir(), 'seti-no-such-docker.sock'), 2000)).toBeNull()
  })
})
