import type { UiModApi } from '@seti/mod-api'
import { RefreshCw, TriangleAlert, Upload } from 'lucide-react'

/** A save failed; the drawing stays in this browser and Seti keeps trying. */
export function FailedBar({ reason }: { reason: string }) {
  return (
    <p role="alert" className="shrink-0 border-b border-border px-3 py-1.5 text-xs text-destructive">
      Not saved, retrying: {reason}
    </p>
  )
}

interface ChangedBarProps {
  api: UiModApi
  /** The file's new version has arrived, so Keep can write over it. */
  canKeep: boolean
  onReload: () => void
  onKeep: () => void
}

/** The file changed on disk, probably by the agent, while the canvas had unsaved work. */
export function ChangedBar({ api, canKeep, onReload, onKeep }: ChangedBarProps) {
  const { Button, Hint } = api.kit
  return (
    <div
      role="alert"
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-warning/40 bg-warning/10 px-3 py-2 text-xs"
    >
      <TriangleAlert className="size-3.5 shrink-0 text-warning-text" />
      <span className="min-w-0 flex-1">Changed on disk while you drew, probably by the agent.</span>
      <Hint text="Show the version on disk and drop your unsaved changes">
        <Button variant="outline" size="xs" disabled={!canKeep} onClick={onReload}>
          <RefreshCw />
          Reload
        </Button>
      </Hint>
      <Hint text="Save your drawing over the version on disk">
        <Button variant="outline" size="xs" disabled={!canKeep} onClick={onKeep}>
          <Upload />
          Keep
        </Button>
      </Hint>
    </div>
  )
}
