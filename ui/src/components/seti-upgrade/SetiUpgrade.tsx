import type { ModKit } from '@seti/mod-api'
import { CircleArrowUp, LoaderCircle, PanelTopOpen } from 'lucide-react'
import { useEffect, useSyncExternalStore, type ComponentProps } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { loadUpgrade, openUpgrade, upgradeStore } from '@/lib/seti-upgrade'
import { STAGE_LABELS, updateHint } from './upgrade-text'

const TOUCH = 'max-md:min-h-11'

/**
 * Update for the newer release About shows, when Seti can upgrade itself here; `fallback`, such
 * as the `seti upgrade` command, everywhere else. A running upgrade shows its step instead.
 */
export function SetiUpgrade({ fallback }: ComponentProps<ModKit['SetiUpgrade']>) {
  const { status } = useSyncExternalStore(upgradeStore.subscribe, upgradeStore.getSnapshot)
  useEffect(() => {
    void loadUpgrade()
  }, [])
  const run = status?.run ?? null
  if (status?.unavailable !== null) {
    return <>{fallback}</>
  }
  if (run?.outcome === 'running') {
    return (
      <div data-upgrade="running" className="flex flex-wrap items-center gap-2">
        <LoaderCircle aria-hidden className="size-4 animate-spin text-muted-foreground" />
        <span>
          Updating to Seti {run.to}: {run.stage === null ? 'starting' : STAGE_LABELS[run.stage]}
        </span>
        <Button
          variant="outline"
          size="xs"
          className={TOUCH}
          onClick={() => {
            openUpgrade(run.id)
          }}
        >
          <PanelTopOpen />
          Details
        </Button>
      </div>
    )
  }
  if (status.release === null) {
    return <>{fallback}</>
  }
  return (
    <div data-upgrade="ready" className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Hint text={updateHint(status.release.version)}>
        <Button
          size="sm"
          className={TOUCH}
          onClick={() => {
            openUpgrade()
          }}
        >
          <CircleArrowUp />
          Update
        </Button>
      </Hint>
      <span className="text-muted-foreground">Restarts Seti; agents mid-turn resume once it is back.</span>
    </div>
  )
}
