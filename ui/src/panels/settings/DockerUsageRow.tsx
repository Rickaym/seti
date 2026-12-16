import { type DockerPruneInput, type DockerPruneResult, type DockerUsage } from '@seti/shared'
import { Container, Eraser } from 'lucide-react'
import { useState } from 'react'
import { apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { refreshStorage } from '@/hooks/useStorage'
import { relativeTime } from '@/lib/time'
import { toast } from '@/lib/toast'
import { bytesLabel } from '@/panels/resources/format'

const parts = (docker: DockerUsage) =>
  [
    ['images', docker.images.bytes],
    ['build cache', docker.build_cache.bytes],
    ['containers', docker.containers.bytes],
    ['volumes', docker.volumes.bytes],
  ] as const

/** The images a prune removes, by name and size, those built here marked; empty when none. */
function imagesWords(docker: DockerUsage): string {
  if (docker.unused_image_count === 0) {
    return ''
  }
  const named = docker.unused_images.map(
    (image) => `${image.name} (${bytesLabel(image.bytes)}${image.built_here ? ', built here' : ''})`,
  )
  const more = docker.unused_image_count - docker.unused_images.length
  const rest = more > 0 ? `, and ${String(more)} more` : ''
  return ` Images that go: ${named.join(', ')}${rest}.`
}

/** What a prune removes for good, said before it runs. */
const pruneDetail = (docker: DockerUsage) =>
  'Every image no container uses goes, including the images of a stack that is down, and all unused ' +
  'build cache. Images built on this machine cannot be downloaded again; they must be rebuilt from ' +
  `their source. Volumes, containers and the images containers use stay.${imagesWords(docker)}`

function usePrune(docker: DockerUsage) {
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const prune = async () => {
    const ok = await confirm({
      title: 'Prune Docker',
      message: `Remove about ${bytesLabel(docker.prunable_bytes)} of unused Docker images and build cache?`,
      detail: pruneDetail(docker),
      confirmLabel: 'Prune',
      variant: 'destructive',
    })
    if (!ok) {
      return
    }
    setBusy(true)
    try {
      const body: DockerPruneInput = { confirm: true }
      const result = await apiPost<DockerPruneResult>('/storage/docker/prune', body)
      toast.success(`Pruned Docker, freed ${bytesLabel(result.freed_bytes)}`)
      refreshStorage()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return { busy, prune }
}

/** Docker's data on a disk as `docker system df` counts it, and the prune of what is unused. */
export function DockerUsageRow({ docker, elsewhere }: { docker: DockerUsage; elsewhere: boolean }) {
  const { busy, prune } = usePrune(docker)
  const breakdown = parts(docker)
    .map(([name, bytes]) => `${name} ${bytesLabel(bytes)}`)
    .join(', ')
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pl-5.5" aria-label="Docker">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <Container className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span>
            Docker <span className="font-semibold tabular-nums">{bytesLabel(docker.total_bytes)}</span>
            {elsewhere && <span className="text-muted-foreground"> on another disk</span>}
            {docker.prunable_bytes > 0 && (
              <span className="text-muted-foreground">, {bytesLabel(docker.prunable_bytes)} unused</span>
            )}
          </span>
        </div>
        <div className="text-xs text-muted-foreground" title={docker.root_dir ?? undefined}>
          {breakdown}; measured {relativeTime(docker.measured_at)}
        </div>
      </div>
      <Hint text="Remove images no container uses and build cache no build uses; never volumes">
        <Button variant="outline" size="xs" disabled={busy || docker.prunable_bytes === 0} onClick={() => void prune()}>
          <Eraser />
          Prune unused
        </Button>
      </Hint>
    </div>
  )
}
