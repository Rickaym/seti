import fs from 'node:fs'
import http from 'node:http'
import { isRecord, type DockerPart, type UnusedImage } from '@seti/shared'

/**
 * The Docker Engine's unix socket: SETI_DOCKER_SOCKET (`off` for none), else the one DOCKER_HOST
 * names, else the usual one. A TCP DOCKER_HOST is never read.
 */
export function dockerSocket(env: Readonly<Record<string, string | undefined>>): string | null {
  const configured = env.SETI_DOCKER_SOCKET?.trim() ?? ''
  if (configured === 'off') {
    return null
  }
  if (configured !== '') {
    return configured
  }
  const host = env.DOCKER_HOST?.trim() ?? ''
  if (host.startsWith('unix://')) {
    return host.slice('unix://'.length)
  }
  return host === '' ? '/var/run/docker.sock' : null
}

interface EngineAnswer {
  status: number
  body: unknown
}

const parse = (text: string): unknown => {
  try {
    return text === '' ? null : JSON.parse(text)
  } catch {
    return null
  }
}

/** One Engine API call over its socket; never a shell and never a TCP host. */
export async function engineCall(
  socket: string,
  method: 'GET' | 'POST',
  route: string,
  timeoutMs: number,
): Promise<EngineAnswer> {
  return new Promise<EngineAnswer>((resolve, reject) => {
    const req = http.request({ socketPath: socket, method, path: route, headers: { host: 'docker' } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => {
        chunks.push(chunk)
      })
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, body: parse(Buffer.concat(chunks).toString('utf8')) })
      })
    })
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Docker did not answer within ${String(Math.round(timeoutMs / 1000))} s`))
    })
    req.on('error', reject)
    req.end()
  })
}

const errorCode = (e: unknown) => (e instanceof Error && 'code' in e ? e.code : undefined)

/** Errors that mean no daemon this user may reach, which is normal and shows nothing. */
const UNREACHABLE = new Set(['ENOENT', 'EACCES', 'ECONNREFUSED', 'ENOTSOCK', 'EPERM'])

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)
const list = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : [])

type Json = Record<string, unknown>

function images(df: Json): DockerPart {
  const all = list(df.Images)
  const layers = num(df.LayersSize)
  const total = layers > 0 ? layers : all.reduce((sum, image) => sum + num(image.Size), 0)
  const used = all
    .filter((image) => num(image.Containers) > 0)
    .reduce((sum, image) => sum + Math.max(0, num(image.Size) - num(image.SharedSize)), 0)
  return { count: all.length, bytes: total, reclaimable_bytes: Math.max(0, total - used) }
}

function containers(df: Json): DockerPart {
  const all = list(df.Containers)
  const stopped = all.filter((container) => container.State !== 'running')
  const size = (items: Json[]) => items.reduce((sum, container) => sum + num(container.SizeRw), 0)
  return { count: all.length, bytes: size(all), reclaimable_bytes: size(stopped) }
}

function volumes(df: Json): DockerPart {
  const all = list(df.Volumes)
  const usage = (volume: Json) => (isRecord(volume.UsageData) ? volume.UsageData : {})
  const size = (items: Json[]) => items.reduce((sum, volume) => sum + num(usage(volume).Size), 0)
  const unused = all.filter((volume) => usage(volume).RefCount === 0)
  return { count: all.length, bytes: size(all), reclaimable_bytes: size(unused) }
}

function buildCache(df: Json): DockerPart {
  const all = list(df.BuildCache).filter((record) => record.Shared !== true)
  const size = (items: Json[]) => items.reduce((sum, record) => sum + num(record.Size), 0)
  return { count: all.length, bytes: size(all), reclaimable_bytes: size(all.filter((record) => record.InUse !== true)) }
}

/** Docker's data by kind, worked out from `GET /system/df` the way `docker system df` does. */
export interface DockerParts {
  images: DockerPart
  containers: DockerPart
  volumes: DockerPart
  build_cache: DockerPart
}

export function dockerParts(df: unknown): DockerParts {
  const body = isRecord(df) ? df : {}
  return { images: images(body), containers: containers(body), volumes: volumes(body), build_cache: buildCache(body) }
}

const NO_TAG = '<none>:<none>'
const textList = (value: unknown) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [])

/** Images no container uses, largest first, by first tag and whether a registry has them. */
function unusedImages(df: unknown): UnusedImage[] {
  const body = isRecord(df) ? df : {}
  return list(body.Images)
    .filter((image) => num(image.Containers) === 0)
    .map((image) => {
      const id = typeof image.Id === 'string' ? image.Id.replace(/^sha256:/, '').slice(0, 12) : 'unnamed'
      const tag = textList(image.RepoTags).find((name) => name !== NO_TAG)
      return { name: tag ?? id, bytes: num(image.Size), built_here: textList(image.RepoDigests).length === 0 }
    })
    .toSorted((a, b) => b.bytes - a.bytes)
}

/** What the storage worker read from the daemon; null when no daemon answers this user. */
export interface DockerProbe {
  parts: DockerParts
  unused: UnusedImage[]
  root_dir: string | null
  /** The device of the data root, to find its disk; null when Seti cannot stat it. */
  root_dev: number | null
  measured_at: string
}

/** Reads Docker's disk use; null when no daemon answers, an error when one fails to. */
export async function probeDocker(socket: string, timeoutMs: number): Promise<DockerProbe | null> {
  let info: EngineAnswer
  try {
    info = await engineCall(socket, 'GET', '/info', timeoutMs)
  } catch (e) {
    const code = errorCode(e)
    if (typeof code === 'string' && UNREACHABLE.has(code)) {
      return null
    }
    throw e
  }
  if (info.status !== 200) {
    return null
  }
  const df = await engineCall(socket, 'GET', '/system/df', timeoutMs)
  if (df.status !== 200) {
    throw new Error(`Docker answered its disk use with HTTP ${String(df.status)}`)
  }
  const root = isRecord(info.body) && typeof info.body.DockerRootDir === 'string' ? info.body.DockerRootDir : null
  const stat = root === null ? null : await fs.promises.stat(root).catch(() => null)
  return {
    parts: dockerParts(df.body),
    unused: unusedImages(df.body),
    root_dir: root,
    root_dev: stat?.dev ?? null,
    measured_at: new Date().toISOString(),
  }
}
