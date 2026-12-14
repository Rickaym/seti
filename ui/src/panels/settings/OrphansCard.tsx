import type { Orphan, OrphanRemoval } from '@seti/shared'
import { Copy, LoaderCircle, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { CardNote } from '@/components/CardNote'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useConfirm } from '@/components/ui/confirm-context'
import { copyText } from '@/lib/copy'
import { relativeTime } from '@/lib/time'
import { bytesLabel, sizeLabel } from '@/panels/resources/format'
import { SettingRow, SettingsCard } from './layout'
import { orphanCount, progressWords, useOrphanRemoval } from './orphan-removal'

/** Where it lies, and when its size was measured. */
function whereWords(orphan: Orphan): string {
  if (orphan.kind === 'worktree_record') {
    return `a worktree record of ${orphan.where}`
  }
  const at = orphan.size?.measured_at ?? null
  const measured = at === null ? '' : `, measured ${relativeTime(at)}`
  return `in ${orphan.where}${measured}`
}

function keptWords(orphan: Orphan): string {
  if (orphan.checking) {
    return 'Checking for unsaved work'
  }
  return orphan.kept === null ? whereWords(orphan) : `Stays: ${orphan.kept}`
}

function OrphanRow({ orphan, picked, onToggle }: { orphan: Orphan; picked: boolean; onToggle: (on: boolean) => void }) {
  return (
    <li className="flex min-h-11 items-center gap-3 px-3 py-2">
      <Checkbox
        aria-label={`Remove ${orphan.path}`}
        checked={picked}
        disabled={orphan.kept !== null}
        onCheckedChange={(on) => {
          onToggle(on === true)
        }}
      />
      <div className="min-w-0 flex-1">
        <Hint slow text={orphan.path}>
          <div className="truncate font-mono">{orphan.path}</div>
        </Hint>
        <Hint slow text={orphan.checking ? undefined : (orphan.kept ?? undefined)}>
          <div className="truncate text-meta text-muted-foreground">{keptWords(orphan)}</div>
        </Hint>
      </div>
      {orphan.kind === 'folder' && <span className="shrink-0 tabular-nums">{sizeLabel(orphan.size)}</span>}
      {orphan.kept !== null && !orphan.checking && (
        <Hint text="Copy the path to open it in a terminal">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Copy path of ${orphan.path}`}
            onClick={() => {
              void copyText(orphan.path, 'Path')
            }}
          >
            <Copy />
          </Button>
        </Hint>
      )}
    </li>
  )
}

/** What the chosen orphans free: the measured bytes, and how many are not measured yet. */
function chosenWords(chosen: readonly Orphan[]): string {
  const folders = chosen.filter((orphan) => orphan.kind === 'folder')
  const unsized = folders.filter((orphan) => orphan.size === null).length
  const bytes = bytesLabel(folders.reduce((sum, orphan) => sum + (orphan.size?.bytes ?? 0), 0))
  return unsized === 0 ? bytes : `at least ${bytes}, ${String(unsized)} not measured yet`
}

function RemoveButton({ count, onClick }: { count: number; onClick: () => void }) {
  return (
    <Button variant="destructive" size="sm" disabled={count === 0} onClick={onClick}>
      <Trash2 />
      {`Remove ${String(count)}`}
    </Button>
  )
}

/** How far a removal got; it runs on the server, so it shows again after a reload. */
function RemovalLine({ removal }: { removal: OrphanRemoval }) {
  return (
    <p role="status" className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground">
      <LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden />
      {progressWords(removal)}
    </p>
  )
}

/** Folders no agent owns and worktree records whose folder is gone; work git has not saved stays. */
export function OrphansCard({
  orphans: listed,
  removal,
}: {
  orphans: readonly Orphan[]
  removal: OrphanRemoval | null
}) {
  const confirm = useConfirm()
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const { running, hidden, remove: removeAll } = useOrphanRemoval(removal)
  const orphans = listed.filter((orphan) => !hidden.has(orphan.path))
  const chosen = orphans.filter((orphan) => orphan.kept === null && picked.has(orphan.path))
  const removable = orphans.filter((orphan) => orphan.kept === null)
  const checking = orphans.filter((orphan) => orphan.checking).length

  const remove = async () => {
    const message = `Remove ${orphanCount(chosen.length)}, ${chosenWords(chosen)}, for good?`
    const detail = 'Folders that hold uncommitted changes or unpushed commits are never removed.'
    if (
      !(await confirm({ title: 'Remove orphans', message, detail, confirmLabel: 'Remove', variant: 'destructive' }))
    ) {
      return
    }
    const paths = chosen.map((orphan) => orphan.path)
    setPicked((before) => new Set([...before].filter((dir) => !paths.includes(dir))))
    await removeAll(paths)
  }

  return (
    <SettingsCard fold title="Orphans" actions={<RemoveButton count={chosen.length} onClick={() => void remove()} />}>
      <SettingRow
        label="No agent owns these"
        stack
        description="Folders of deleted agents and failed starts in Seti's folders, and worktree records whose folder is gone. A folder with uncommitted changes, a stash or commits on no remote and in no merged PR stays."
      >
        <Button
          variant="outline"
          size="sm"
          disabled={removable.length === 0}
          onClick={() => {
            setPicked(new Set(removable.map((orphan) => orphan.path)))
          }}
        >
          Select all
        </Button>
      </SettingRow>
      {running !== null && <RemovalLine removal={running} />}
      {checking > 0 && (
        <CardNote>
          Checking {orphanCount(checking)} for unsaved work; each can be picked once its check answers.
        </CardNote>
      )}
      {orphans.length === 0 && running === null && <CardNote>No orphans; every folder belongs to an agent.</CardNote>}
      {orphans.length > 0 && (
        <ul aria-label="Orphans" className="divide-y divide-border">
          {orphans.map((orphan) => (
            <OrphanRow
              key={orphan.path}
              orphan={orphan}
              picked={picked.has(orphan.path)}
              onToggle={(on) => {
                setPicked((before) => {
                  const next = new Set(before)
                  if (on) {
                    next.add(orphan.path)
                  } else {
                    next.delete(orphan.path)
                  }
                  return next
                })
              }}
            />
          ))}
        </ul>
      )}
    </SettingsCard>
  )
}
