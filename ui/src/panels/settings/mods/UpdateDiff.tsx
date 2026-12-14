import { formatBytes, MOD_DIFF_LIMITS, type DiffRow, type ModFileDiff, type ModUpdateFile } from '@seti/shared'
import { FileDiff, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet, errorText } from '@/api'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { fileChange, hiddenCount, reviewMoved } from './install-state'

const ROW: Record<DiffRow['kind'], string> = {
  same: 'text-muted-foreground',
  add: 'bg-diff-add/15 text-foreground',
  del: 'bg-diff-del/15 text-foreground',
  skip: 'bg-sidebar text-muted-foreground/80',
}

const MARK: Record<DiffRow['kind'], string> = { same: ' ', add: '+', del: '-', skip: ' ' }

const short = (hash: string | null) => (hash === null ? 'none' : `sha256:${hash.slice(0, 12)}`)

/** The rows of a text diff as plain text in their own scroller; long lines scroll inside it. */
function DiffRows({ rows }: { rows: DiffRow[] }) {
  return (
    <div
      role="region"
      aria-label="Diff"
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrolling region needs keyboard focus
      tabIndex={0}
      className="focus-ring-inset min-h-0 flex-1 overflow-auto overscroll-contain rounded-[10px] border border-border bg-code py-0.5 font-mono text-xs"
    >
      <div className="w-max min-w-full">
        {rows.map((row, at) => (
          <div
            key={String(at)}
            className={cn('grid grid-cols-[1.25rem_auto] px-2 leading-relaxed whitespace-pre', ROW[row.kind])}
          >
            <span
              aria-hidden
              className={cn(row.kind === 'add' && 'text-diff-add', row.kind === 'del' && 'text-diff-del')}
            >
              {MARK[row.kind]}
            </span>
            <span>{row.kind === 'skip' ? `${String(row.count)} unchanged lines` : row.text}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

/** One file's change as Seti sent it: text rows, or why it shows no text. */
function FileDiffView({ diff }: { diff: ModFileDiff | string | undefined }) {
  if (diff === undefined) {
    return <p className="text-muted-foreground">Loading...</p>
  }
  if (typeof diff === 'string') {
    return <p className="text-destructive">{diff}</p>
  }
  const notes = [
    fileChange(diff),
    diff.kind === 'binary' &&
      `Binary file, shown by hash only: ${short(diff.before_sha256)} to ${short(diff.after_sha256)}.`,
    diff.kind === 'too_large' && `Too large to show here: ${formatBytes(diff.changed_bytes)} changed.`,
    diff.kind === 'text' &&
      diff.broken &&
      `Lines over ${String(MOD_DIFF_LIMITS.lineChars)} characters are broken into several rows.`,
  ].filter((note) => typeof note === 'string')
  return (
    <>
      {notes.map((note) => (
        <p key={note} className="shrink-0 text-xs text-muted-foreground wrap-anywhere">
          {note}
        </p>
      ))}
      {diff.kind === 'text' && diff.hidden > 0 && (
        <p className="flex shrink-0 gap-2 text-xs text-warning">
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {`This file has ${hiddenCount(diff.hidden)}, shown as <U+...>. Code rarely needs them; they can make it read differently from what runs.`}
        </p>
      )}
      {diff.kind === 'text' && <DiffRows rows={diff.rows} />}
    </>
  )
}

/** Reads each file's diff once, when its tab first opens. */
function useDiffs(modId: string, hash: string, path: string) {
  const [diffs, setDiffs] = useState<ReadonlyMap<string, ModFileDiff | string>>(new Map())
  const has = diffs.has(path)
  useEffect(() => {
    if (has) {
      return
    }
    const abort = new AbortController()
    const keep = (value: ModFileDiff | string) => {
      setDiffs((was) => new Map(was).set(path, value))
    }
    const query = new URLSearchParams({ hash, path }).toString()
    apiGet<ModFileDiff>(`/mod-admin/mods/${modId}/update/diff?${query}`, abort.signal).then(keep, (e: unknown) => {
      if (abort.signal.aborted) {
        return
      }
      keep(`Seti did not read the diff: ${errorText(e)}`)
      reviewMoved(e)
    })
    return () => {
      abort.abort()
    }
  }, [modId, hash, path, has])
  return diffs
}

/** A waiting version's changed files, one tab each; full screen on a phone. */
export function UpdateDiffDialog({
  modId,
  hash,
  title,
  files,
  first,
  onClose,
}: {
  modId: string
  /** The package hash of the version the card shows; Seti refuses once another one waits. */
  hash: string
  title: string
  files: ModUpdateFile[]
  first: string
  onClose: () => void
}) {
  const [path, setPath] = useState(first)
  const diffs = useDiffs(modId, hash, path)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent
        sheet={false}
        aria-describedby={undefined}
        className={cn(
          'flex flex-col gap-3 overflow-hidden md:h-[85dvh] md:max-w-5xl',
          'max-md:inset-0 max-md:h-dvh max-md:max-h-none max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:overflow-hidden max-md:rounded-none max-md:border-0',
        )}
      >
        <DialogHeader className="shrink-0" lead={<FileDiff aria-hidden className="size-4 shrink-0" />}>
          <DialogTitle className="truncate">{title}</DialogTitle>
        </DialogHeader>
        <Tabs value={path} onValueChange={setPath} className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="-mx-1 shrink-0 overflow-x-auto border-b border-border px-1 [scrollbar-width:none]">
            <TabsList variant="line" aria-label="Changed files" className="h-8">
              {files.map((file) => (
                <TabsTrigger key={file.path} value={file.path} className="flex-none px-2.5 font-mono">
                  {file.path}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          {files.map((file) => (
            <TabsContent key={file.path} value={file.path} className="flex min-h-0 flex-col gap-2">
              <FileDiffView diff={diffs.get(file.path)} />
            </TabsContent>
          ))}
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
