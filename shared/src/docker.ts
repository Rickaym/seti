import { z } from 'zod'
import { formatBytes } from './attachments.js'

/** One kind of Docker data, as `docker system df` reports it. */
export interface DockerPart {
  count: number
  bytes: number
  /** What removing the unused ones would free. */
  reclaimable_bytes: number
}

/** Docker's disk use, read from the daemon by the storage worker; null fields Docker did not say. */
export interface DockerUsage {
  images: DockerPart
  containers: DockerPart
  volumes: DockerPart
  build_cache: DockerPart
  total_bytes: number
  /** What Prune unused frees: images no container uses and build cache no build uses. */
  prunable_bytes: number
  measured_at: string
  /** Docker's data root, such as /var/lib/docker; null when Docker did not say. */
  root_dir: string | null
  /** The Disks row (its path) of the disk the data root is on; null for a disk Seti does not watch. */
  disk_path: string | null
}

/** Pruning removes images and build cache for good, so the caller says it means it. */
export const dockerPruneInput = z.object({ confirm: z.literal(true, 'confirm the prune') })
export type DockerPruneInput = z.input<typeof dockerPruneInput>

export interface DockerPruneResult {
  images_deleted: number
  freed_bytes: number
}

/** Docker counts as one of a disk's largest consumers from this share of its used space. */
const DOCKER_SHARE = 0.2

/** "Docker holds 128 GB of it" when Docker takes a large share of the used space; else null. */
export function diskDockerText(disk: {
  total_bytes: number
  free_bytes: number
  docker_bytes?: number
}): string | null {
  const used = disk.total_bytes - disk.free_bytes
  if (disk.docker_bytes === undefined || used <= 0 || disk.docker_bytes < used * DOCKER_SHARE) {
    return null
  }
  return `Docker holds ${formatBytes(disk.docker_bytes)} of it`
}
