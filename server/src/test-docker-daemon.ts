import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

/** One call the fake daemon got: its method and path with the query. */
interface DaemonCall {
  method: string
  url: string
}

export interface FakeDaemon {
  socket: string
  calls: DaemonCall[]
  /** What `GET /system/df` answers from now on. */
  setDiskUse: (df: unknown) => void
  /** Image names whose removal Docker refuses, as for an image a container uses. */
  inUse: Set<string>
  close: () => Promise<void>
}

/** `docker system df` of a host whose build cache and unused images fill most of its disk. */
export const DF_SAMPLE = {
  LayersSize: 9000,
  Images: [
    {
      Id: 'sha256:aaa111',
      Containers: 1,
      Size: 3000,
      SharedSize: 1000,
      RepoTags: ['db:16'],
      RepoDigests: ['db@sha256:1'],
    },
    {
      Id: 'sha256:bbb222bbb222bbb',
      Containers: 0,
      Size: 4000,
      SharedSize: 1000,
      RepoTags: ['<none>:<none>'],
      RepoDigests: [],
    },
    {
      Id: 'sha256:ccc333',
      Containers: 0,
      Size: 2000,
      SharedSize: 0,
      RepoTags: ['cache:7'],
      RepoDigests: ['cache@sha256:2'],
    },
  ],
  Containers: [
    { State: 'running', SizeRw: 100 },
    { State: 'exited', SizeRw: 50 },
  ],
  Volumes: [{ UsageData: { Size: 700, RefCount: 1 } }, { UsageData: { Size: 300, RefCount: 0 } }],
  BuildCache: [
    { Size: 5000, InUse: false, Shared: false },
    { Size: 1000, InUse: true, Shared: false },
    { Size: 800, InUse: false, Shared: true },
  ],
}

/** A Docker Engine on a unix socket that answers info, df, removals and prunes, noting each call. */
export async function startFakeDaemon(rootDir: string): Promise<FakeDaemon> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-docker-'))
  const socket = path.join(dir, 'docker.sock')
  const calls: DaemonCall[] = []
  const answers: Record<string, unknown> = {
    'GET /info': { DockerRootDir: rootDir },
    'GET /system/df': DF_SAMPLE,
    'POST /images/prune': { ImagesDeleted: [{ Deleted: 'sha256:a' }, { Untagged: 'b:latest' }], SpaceReclaimed: 6000 },
    'POST /build/prune': { CachesDeleted: ['c1'], SpaceReclaimed: 5000 },
  }
  const inUse = new Set<string>()
  const server = http.createServer((req, res) => {
    const url = req.url ?? '/'
    calls.push({ method: req.method ?? '', url })
    const route = url.split('?')[0] ?? ''
    if (req.method === 'DELETE' && route.startsWith('/images/')) {
      const refused = inUse.has(decodeURIComponent(route.slice('/images/'.length)))
      res.writeHead(refused ? 409 : 200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(refused ? { message: 'conflict: image is being used' } : [{ Untagged: route }]))
      return
    }
    const body = answers[`${req.method ?? ''} ${route}`]
    res.writeHead(body === undefined ? 404 : 200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body ?? { message: 'page not found' }))
  })
  await new Promise<void>((resolve) => {
    server.listen(socket, resolve)
  })
  return {
    socket,
    calls,
    setDiskUse: (df) => {
      answers['GET /system/df'] = df
    },
    inUse,
    close: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve()
        })
      })
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}
