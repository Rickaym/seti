import type { DockerPruneResult, DockerUnused, PruneSkip, UnusedImage } from '@seti/shared'
import { audit } from './audit.js'
import { DOCKER_SOCKET } from './config.js'
import { engineCall, imageTags, unusedImages } from './docker-engine.js'
import { measureAgain } from './docker-usage.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'

/** Reading Docker's disk use answers within this long, as Storage's own reading does. */
const DF_TIMEOUT_MS = 60_000
/** Removing one image, or pruning a large build cache, takes a while on a busy disk. */
const REMOVE_TIMEOUT_MS = 10 * 60_000
/** How many removed images one audit event names; the count and bytes cover the rest. */
const AUDIT_NAMES_MAX = 50

const UNUSED_CACHE = '/build/prune?all=true'

function daemon(socket: string | null): string {
  if (socket === null) {
    throw new HttpError(409, 'Seti reads no Docker daemon')
  }
  return socket
}

/** Docker's disk-use answer as it stands now. */
async function diskUseNow(socket: string): Promise<unknown> {
  const df = await engineCall(socket, 'GET', '/system/df', DF_TIMEOUT_MS)
  if (df.status !== 200) {
    throw new HttpError(502, `Docker answered its disk use with HTTP ${String(df.status)}`)
  }
  return df.body
}

/** The images a prune would remove, read from Docker now, for the confirmation to list. */
export async function dockerUnusedNow(socket: string | null = DOCKER_SOCKET): Promise<DockerUnused> {
  const images = unusedImages(await diskUseNow(daemon(socket)))
  return { images, built_here_count: images.filter((image) => image.built_here).length }
}

const dockerMessage = (body: unknown) =>
  typeof body === 'object' && body !== null && 'message' in body && typeof body.message === 'string'
    ? body.message
    : null

/**
 * Removes one unused image by each of its tags, or by its id when it has none, never forced, so
 * Docker itself refuses an image a container uses; null once it is gone, else why it stays.
 */
async function removeImage(socket: string, df: unknown, image: UnusedImage): Promise<string | null> {
  const names = imageTags(df, image.id)
  for (const name of names.length === 0 ? [image.id] : names) {
    const answer = await engineCall(socket, 'DELETE', `/images/${encodeURIComponent(name)}`, REMOVE_TIMEOUT_MS)
    if (answer.status === 409) {
      return 'a container uses it now'
    }
    if (answer.status !== 200 && answer.status !== 404) {
      return dockerMessage(answer.body) ?? `Docker refused with HTTP ${String(answer.status)}`
    }
  }
  return null
}

async function pruneCache(socket: string): Promise<number> {
  const answer = await engineCall(socket, 'POST', UNUSED_CACHE, REMOVE_TIMEOUT_MS)
  if (answer.status !== 200) {
    throw new HttpError(502, `Docker refused the build cache prune with HTTP ${String(answer.status)}`)
  }
  const reclaimed = (answer.body as { SpaceReclaimed?: unknown } | null)?.SpaceReclaimed
  return typeof reclaimed === 'number' && reclaimed > 0 ? reclaimed : 0
}

/**
 * Removes the images the user's confirmation listed, by id, and the build cache no build uses;
 * never volumes, containers or an image a container uses. Docker is read again first: a listed
 * image a container uses by now, or one that is gone, stays and is named in `skipped`, and an
 * image not listed is never touched. Only the user does this; it is audited.
 */
export async function pruneListed(
  ids: readonly string[],
  socket: string | null = DOCKER_SOCKET,
  remeasure: (socket: string) => Promise<void> = measureAgain,
): Promise<DockerPruneResult> {
  refuseDelegates('prune Docker images and build cache')
  const engine = daemon(socket)
  const df = await diskUseNow(engine)
  const unused = new Map(unusedImages(df).map((image) => [image.id, image]))
  const removed: UnusedImage[] = []
  const skipped: PruneSkip[] = []
  for (const id of new Set(ids)) {
    const image = unused.get(id)
    const why = image === undefined ? 'a container uses it now, or it is gone' : await removeImage(engine, df, image)
    if (image !== undefined && why === null) {
      removed.push(image)
    } else {
      skipped.push({ name: image?.name ?? id.replace(/^sha256:/, '').slice(0, 12), why: why ?? '' })
    }
  }
  const freed = removed.reduce((sum, image) => sum + image.bytes, 0) + (await pruneCache(engine))
  await remeasure(engine)
  await audit.record({
    actor: 'user',
    kind: 'system.docker_pruned',
    subject_type: 'system',
    summary: `Pruned ${String(removed.length)} unused Docker image(s) and build cache, ${String(freed)} bytes`,
    detail: {
      images_deleted: removed.length,
      freed_bytes: freed,
      images: removed.slice(0, AUDIT_NAMES_MAX).map((image) => image.name),
      skipped: skipped.length,
    },
  })
  return { images_deleted: removed.length, freed_bytes: freed, skipped }
}
