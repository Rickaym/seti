import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { paths } from './env.js'

const GB = 1024 ** 3

/** One call the fake daemon got, as method and path with its query decoded. */
export const dockerCalls: string[] = []

let pruned = false

/** `docker system df` of a host where agents' builds filled the disk, and of it after a prune. */
function df() {
  const unused = pruned
    ? []
    : [
        {
          Id: `sha256:${'a'.repeat(64)}`,
          Containers: 0,
          Size: 60 * GB,
          SharedSize: 0,
          RepoTags: ['shop-web:latest'],
          RepoDigests: [],
        },
        {
          Id: `sha256:${'b'.repeat(64)}`,
          Containers: 0,
          Size: 20 * GB,
          SharedSize: 0,
          RepoTags: ['postgres:16'],
          RepoDigests: ['postgres@sha256:16'],
        },
      ]
  return {
    LayersSize: pruned ? 10 * GB : 90 * GB,
    Images: [
      { Id: `sha256:${'c'.repeat(64)}`, Containers: 1, Size: 10 * GB, SharedSize: 0, RepoTags: ['app:1'] },
      ...unused,
    ],
    Containers: [{ State: 'running', SizeRw: 2 * GB }],
    Volumes: [{ UsageData: { Size: 6 * GB, RefCount: 0 } }],
    BuildCache: [
      { Size: pruned ? 0 : 28 * GB, InUse: false, Shared: false },
      { Size: 2 * GB, InUse: true, Shared: false },
    ],
  }
}

function answer(route: string): unknown {
  switch (route) {
    case 'GET /info':
      return { DockerRootDir: paths.root }
    case 'GET /system/df':
      return df()
    case 'POST /build/prune':
      return { CachesDeleted: ['e2e'], SpaceReclaimed: 28 * GB }
    case 'DELETE /images/shop-web:latest':
    case 'DELETE /images/postgres:16':
      pruned = true
      return [{ Untagged: route }]
    default:
      return undefined
  }
}

const socket = path.join(paths.root, 'docker.sock')

/** A Docker daemon on a unix socket in this worker's folder, up before its Seti starts. */
async function listen(): Promise<void> {
  fs.mkdirSync(paths.root, { recursive: true })
  fs.rmSync(socket, { force: true })
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url ?? '/')
    dockerCalls.push(`${req.method ?? ''} ${url}`)
    const body = answer(`${req.method ?? ''} ${url.split('?')[0] ?? ''}`)
    res.writeHead(body === undefined ? 404 : 200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body ?? { message: 'page not found' }))
  })
  await new Promise<void>((resolve) => {
    server.listen(socket, resolve)
  })
  server.unref()
}

await listen()

export const DOCKER_ENV = { SETI_DOCKER_SOCKET: socket }
