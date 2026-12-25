import type { FilePin } from '@seti/shared'
import { Pin } from 'lucide-react'
import { useEffect } from 'react'
import { Badge } from '@/components/ui/badge'
import { startPolling } from '@/lib/poll-loop'
import { relativeTime } from '@/lib/time'
import type { ListedEntry } from '@/panels/files/FileList'
import { PinToggle, RowMenu } from '@/panels/files/PinControls'
import { FILE_ICONS, fileLook } from '@/panels/files/file-icon'
import { pinsFull, reloadPins, useLoadedFilePins } from '@/panels/files/file-pins'
import { useFileWatch } from '@/panels/files/useFileWatch'

/** Folders watched for changes at most; pins in further folders refresh with the poll. */
const WATCHED_FOLDERS = 4
const PINS_POLL_MS = 30_000

const whereOf = (pin: FilePin) => [pin.root_label, pin.folder].filter((part) => part !== '').join(' / ')

/** Reloads the pins whenever the folder of one of them changes on disk. */
function FolderWatch({ taskId, root, path }: { taskId: string; root: string; path: string }) {
  useFileWatch({ taskId, root, path, dotfiles: true }, () => {
    void reloadPins(taskId)
  })
  return null
}

function PinRow({ taskId, pin, onOpen }: { taskId: string; pin: FilePin; onOpen: (entry: ListedEntry) => void }) {
  const Icon = FILE_ICONS[fileLook(pin.name, 'file')]
  const where = whereOf(pin)
  const unpin = <PinToggle row taskId={taskId} root={pin.root} path={pin.path} />
  const text = (
    <span className="flex min-w-0 flex-1 items-baseline gap-2 max-md:flex-col max-md:gap-0">
      <span className="max-w-full shrink-0 truncate text-ui md:max-w-[60%]">{pin.name}</span>
      {where !== '' && <span className="max-w-full min-w-0 truncate text-meta text-muted-foreground">{where}</span>}
    </span>
  )
  if (pin.missing || pin.mtime === null) {
    return (
      <li className="group/row flex min-h-8 items-center gap-2 pr-2 pl-3 pointer-coarse:min-h-11">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        {text}
        <Badge variant="outline">missing</Badge>
        {unpin}
      </li>
    )
  }
  const entry: ListedEntry = {
    root: pin.root,
    path: pin.path,
    name: pin.name,
    type: 'file',
    size: pin.size ?? 0,
    mtime: pin.mtime,
  }
  return (
    <li>
      <RowMenu target={{ taskId, root: pin.root, path: pin.path, type: 'file' }}>
        <div className="group/row flex items-center pr-2 hover:bg-accent">
          <button
            type="button"
            className="flex h-8 min-w-0 flex-1 items-center gap-2 pr-1.5 pl-3 text-left max-md:h-auto max-md:py-1.5 pointer-coarse:min-h-11"
            onClick={() => {
              onOpen(entry)
            }}
          >
            <Icon className="size-4 shrink-0 text-muted-foreground" />
            {text}
            {pin.changed && (
              <span
                role="img"
                aria-label="Changed since you last opened it"
                className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
              />
            )}
            <span className="sr-only shrink-0 text-right text-meta text-muted-foreground tabular-nums">
              {relativeTime(pin.mtime)}
            </span>
          </button>
          {unpin}
        </div>
      </RowMenu>
    </li>
  )
}

/**
 * The agent's pinned files above its folders, in the order they were pinned, each kept current as
 * it changes; nothing while none is pinned.
 */
export function PinnedFiles({ taskId, onOpen }: { taskId: string; onOpen: (entry: ListedEntry) => void }) {
  const pins = useLoadedFilePins(taskId)
  useEffect(() => startPolling(() => void reloadPins(taskId), PINS_POLL_MS), [taskId])
  if (pins === null || pins.pins.length === 0) {
    return null
  }
  const folders = [
    ...new Map(
      pins.pins.filter((pin) => !pin.missing).map((pin) => [`${pin.root}:${pin.folder}`, pin] as const),
    ).values(),
  ].slice(0, WATCHED_FOLDERS)
  return (
    <section aria-label="Pinned files" className="shrink-0 border-b border-border">
      <h3 className="flex items-center gap-1.5 px-3 pt-2 pb-1 text-meta font-medium text-muted-foreground">
        <Pin className="size-3.5" />
        Pinned
      </h3>
      <ul className="flex gap-2 overflow-x-auto px-3 pb-2 [&>li]:w-60 [&>li]:shrink-0 [&>li]:rounded-lg [&>li]:border [&>li]:border-border">
        {pins.pins.map((pin) => (
          <PinRow key={pin.id} taskId={taskId} pin={pin} onOpen={onOpen} />
        ))}
      </ul>
      {pinsFull(pins) && (
        <p className="px-3 pb-2 text-meta text-muted-foreground">
          Pinned holds {pins.max} files; unpin one to pin another.
        </p>
      )}
      {folders.map((pin) => (
        <FolderWatch key={`${pin.root}:${pin.folder}`} taskId={taskId} root={pin.root} path={pin.folder} />
      ))}
    </section>
  )
}
