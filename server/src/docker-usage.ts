import fs from 'node:fs'
import type { DiskWatch, DockerPruneResult, DockerUsage } from '@seti/shared'
import { audit } from './audit.js'
import { DOCKER_SOCKET } from './config.js'
import { engineCall, type DockerProbe } from './docker-engine.js'
import { refuseDelegates } from './ea-guard.js'
import { errorText } from './error-text.js'
import { HttpError } from './http.js'
import { storageWorker } from './storage-worker.js'

/** Docker's disk use moves with builds; reading it every 10 minutes at most is enough. */
const DOCKER_TTL_MS = 10 * 60_000
const DOCKER_GAP_MS = 30_000
/** The images a prune's confirmation names; the rest are counted. */
const UNUSED_SHOWN = 20
/** `docker system df` walks every container's layer, which can take a while on a full disk. */
const DF_TIMEOUT_MS = 60_000
/** A prune of a large build cache takes minutes. */
const PRUNE_TIMEOUT_MS = 10 * 60_000

const reading: { probe: DockerProbe | null; at: number; tried: number; running: Promise<void> | null } = {
  probe: null,
  at: 0,
  tried: 0,
  running: null,
}

/** Reads Docker's disk use in the storage worker; a failure keeps the last reading. */
async function measure(socket: string): Promise<void> {
  reading.running ??= storageWorker
    .run('docker', { kind: 'docker', socket, timeoutMs: DF_TIMEOUT_MS }, { timeoutMs: DF_TIMEOUT_MS * 2 })
    .then((probe) => {
      reading.probe = probe
      reading.at = Date.now()
    })
    .catch((e: unknown) => {
      process.stderr.write(`docker: reading its disk use failed: ${errorText(e)}\n`)
    })
    .finally(() => {
      reading.running = null
    })
  return reading.running
}

/** A new reading after one already running, so Storage shows what a prune left. */
async function measureAgain(socket: string): Promise<void> {
  await reading.running
  await measure(socket)
}

/** The last reading of Docker's disk use, and a new one in the background when it is old. */
function dockerProbe(socket: string | null = DOCKER_SOCKET, at = Date.now()): DockerProbe | null {
  if (socket === null) {
    return null
  }
  if (at - reading.at > DOCKER_TTL_MS && at - reading.tried > DOCKER_GAP_MS) {
    reading.tried = at
    void measure(socket)
  }
  return reading.probe
}

function total(probe: DockerProbe): number {
  const { images, containers, volumes, build_cache } = probe.parts
  return images.bytes + containers.bytes + volumes.bytes + build_cache.bytes
}

/** What Docker's data takes on the disk of this device; undefined when its data root is elsewhere. */
export function dockerBytesOn(dev: number, probe: DockerProbe | null = dockerProbe()): number | undefined {
  return probe !== null && probe.root_dev === dev ? total(probe) : undefined
}

async function deviceOf(dir: string): Promise<number | null> {
  return (await fs.promises.stat(dir).catch(() => null))?.dev ?? null
}

/** Docker's disk use for Storage, placed on the Disks row it belongs to. */
export async function dockerUsage(
  disks: readonly DiskWatch[],
  probe: DockerProbe | null = dockerProbe(),
): Promise<DockerUsage | null> {
  if (probe === null) {
    return null
  }
  const devices = await Promise.all(disks.map(async (disk) => ({ path: disk.path, dev: await deviceOf(disk.path) })))
  const row = probe.root_dev === null ? undefined : devices.find((disk) => disk.dev === probe.root_dev)
  const { images, build_cache } = probe.parts
  return {
    ...probe.parts,
    total_bytes: total(probe),
    prunable_bytes: images.reclaimable_bytes + build_cache.reclaimable_bytes,
    measured_at: probe.measured_at,
    root_dir: probe.root_dir,
    disk_path: row?.path ?? null,
    unused_images: probe.unused.slice(0, UNUSED_SHOWN),
    unused_image_count: probe.unused.length,
  }
}

const UNUSED_IMAGES = `/images/prune?filters=${encodeURIComponent(JSON.stringify({ dangling: ['false'] }))}`
const UNUSED_CACHE = '/build/prune?all=true'

async function prune(socket: string, route: string): Promise<Record<string, unknown>> {
  const answer = await engineCall(socket, 'POST', route, PRUNE_TIMEOUT_MS)
  if (answer.status !== 200) {
    throw new HttpError(502, `Docker refused the prune with HTTP ${String(answer.status)}`)
  }
  return typeof answer.body === 'object' && answer.body !== null ? (answer.body as Record<string, unknown>) : {}
}

const count = (value: unknown) => (Array.isArray(value) ? value.length : 0)
const bytes = (value: unknown) => (typeof value === 'number' && value > 0 ? value : 0)

/**
 * Removes images no container uses and build cache no build uses; never volumes, containers or
 * an image a container uses. Only the user does this, after a confirmation that names the amount.
 */
export async function pruneDocker(
  socket: string | null = DOCKER_SOCKET,
  remeasure: (socket: string) => Promise<void> = measureAgain,
): Promise<DockerPruneResult> {
  refuseDelegates('prune Docker images and build cache')
  if (socket === null) {
    throw new HttpError(409, 'Seti reads no Docker daemon')
  }
  const images = await prune(socket, UNUSED_IMAGES)
  const cache = await prune(socket, UNUSED_CACHE)
  const result = {
    images_deleted: count(images.ImagesDeleted),
    freed_bytes: bytes(images.SpaceReclaimed) + bytes(cache.SpaceReclaimed),
  }
  await remeasure(socket)
  await audit.record({
    actor: 'user',
    kind: 'system.docker_pruned',
    subject_type: 'system',
    summary: `Pruned unused Docker images and build cache, ${String(result.freed_bytes)} bytes`,
    detail: { images_deleted: result.images_deleted, freed_bytes: result.freed_bytes },
  })
  return result
}
