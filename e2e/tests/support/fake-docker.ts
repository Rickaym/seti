import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

const GB = 1024 ** 3

/** A prune by the nightly clean three days ago that freed 25 GB, as Storage reads it back. */
export async function seedNightlyDockerPrune(): Promise<void> {
  const db = openSeedDb()
  const at = new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString()
  await db.run(
    `INSERT INTO clone_sweep_result (night, task_id, path, action, why, bytes, folders, reason, at)
     VALUES (?, NULL, 'docker', 'pruned', 'docker unused', ?, 1, 'unused images', ?)`,
    at.slice(0, 10),
    25 * GB,
    at,
  )
  await db.close()
}

/** One call the fake daemon got, as method and path with its query decoded. */
export const dockerCalls: string[] = []

let pruned = false

/** `docker system df` of a host where agents' builds filled the disk, and of it after a prune. */
function df() {
  const unused = pruned ? [] : [{ Containers: 0, Size: 80 * GB, SharedSize: 0 }]
  return {
    LayersSize: pruned ? 10 * GB : 90 * GB,
    Images: [{ Containers: 1, Size: 10 * GB, SharedSize: 0 }, ...unused],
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
    case 'POST /images/prune':
      pruned = true
      return { ImagesDeleted: [{ Deleted: 'sha256:e2e' }], SpaceReclaimed: 80 * GB }
    case 'POST /build/prune':
      return { CachesDeleted: ['e2e'], SpaceReclaimed: 28 * GB }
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
