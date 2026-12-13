import type { ModPendingUpdate, ModUpdateChangelog } from '@seti/shared'
import { FileCode, FileDiff, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet, errorText } from '@/api'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { CALM_FRAME } from '@/panels/settings/card-style'
import { ModMarkdown } from './ModMarkdown'
import { UpdateDiffDialog } from './UpdateDiff'
import { fileChange, hiddenCount, reviewMoved } from './install-state'

/** Each file the waiting version adds, removes or changes, with its sizes and its diff. */
export function UpdateFiles({ modId, title, pending }: { modId: string; title: string; pending: ModPendingUpdate }) {
  const [open, setOpen] = useState<string | null>(null)
  if (pending.files.length === 0) {
    return null
  }
  return (
    <>
      <ul aria-label="Files the update changes" className={cn('border border-border bg-background', CALM_FRAME)}>
        {pending.files.map((file) => (
          <li
            key={file.path}
            aria-label={file.path}
            className="flex items-center gap-2 border-b border-border px-3 py-2 last:border-b-0"
          >
            <FileCode aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block font-mono text-xs wrap-anywhere">{file.path}</span>
              <span className="block text-xs text-muted-foreground">{fileChange(file)}</span>
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setOpen(file.path)
              }}
            >
              <FileDiff />
              View diff
            </Button>
          </li>
        ))}
      </ul>
      {open !== null && (
        <UpdateDiffDialog
          modId={modId}
          hash={pending.hash}
          title={title}
          files={pending.files}
          first={open}
          onClose={() => {
            setOpen(null)
          }}
        />
      )}
    </>
  )
}

/** The waiting version's changelog, clearly the author's claim; nothing when it has none. */
export function UpdateChangelog({ modId, hash }: { modId: string; hash: string }) {
  const [notes, setNotes] = useState<ModUpdateChangelog | string | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    const url = `/mod-admin/mods/${modId}/update/changelog?hash=${encodeURIComponent(hash)}`
    apiGet<ModUpdateChangelog>(url, abort.signal).then(setNotes, (e: unknown) => {
      if (abort.signal.aborted) {
        return
      }
      setNotes(`Seti did not read the changelog: ${errorText(e)}`)
      reviewMoved(e)
    })
    return () => {
      abort.abort()
    }
  }, [modId, hash])
  if (typeof notes === 'string') {
    return <p className="text-destructive">{notes}</p>
  }
  if (notes?.text === null || notes === null) {
    return null
  }
  return (
    <section aria-label="Changelog" className="space-y-1">
      <p className="text-xs text-muted-foreground">
        The changelog, in the author&apos;s words. Seti has not checked it; the files above are what changed.
      </p>
      {notes.hidden > 0 && (
        <p className="flex gap-2 text-xs text-warning">
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {`It has ${hiddenCount(notes.hidden)}, shown as <U+...>.`}
        </p>
      )}
      <div
        role="region"
        aria-label="Changelog text"
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrolling region needs keyboard focus
        tabIndex={0}
        className={cn('focus-ring-inset max-h-64 overflow-y-auto border border-border bg-background p-3', CALM_FRAME)}
      >
        <ModMarkdown text={notes.text} empty="" />
      </div>
    </section>
  )
}
