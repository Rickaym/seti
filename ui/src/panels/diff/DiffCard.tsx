import {
  CHANGE_DIFF_LINES_MAX,
  type ChangedFile,
  type ChangeHunk,
  type ChangeLine,
  type FileChange,
} from '@seti/shared'
import { FileCode } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ChangeCounts } from './ChangeCounts'
import type { FileChangeState } from './useFileChange'

const ROW: Record<ChangeLine['kind'], string> = {
  same: 'text-muted-foreground',
  add: 'bg-diff-add/15 text-foreground',
  del: 'bg-diff-del/15 text-foreground',
}

const MARK: Record<ChangeLine['kind'], string> = { same: '', add: '+', del: '-' }

const LINE = 'grid grid-cols-[2.5rem_1rem_minmax(0,1fr)] pr-3 leading-relaxed whitespace-pre'

/** What a hunk's header row says: its ranges, or that the whole file is new or gone. */
function hunkLabel(hunk: ChangeHunk, status: FileChange['status']): string {
  if (status === 'added') {
    return 'New file'
  }
  return status === 'deleted' ? 'Deleted file' : hunk.header
}

function Hunk({ hunk, status }: { hunk: ChangeHunk; status: FileChange['status'] }) {
  return (
    <>
      <div className={cn(LINE, 'bg-sidebar text-muted-foreground/80')}>
        <span />
        <span />
        <span>{hunkLabel(hunk, status)}</span>
      </div>
      {hunk.lines.map((line, at) => (
        <div key={at} className={cn(LINE, ROW[line.kind])}>
          <span className="pr-2 text-right text-muted-foreground/70 tabular-nums select-none">
            {line.kind === 'del' ? line.old : line.new}
          </span>
          <span
            aria-hidden
            className={cn(
              'select-none',
              line.kind === 'add' && 'text-diff-add',
              line.kind === 'del' && 'text-diff-del',
            )}
          >
            {MARK[line.kind]}
          </span>
          <span>{line.text}</span>
        </div>
      ))}
    </>
  )
}

/** Why a file shows no lines, in place of its hunks. */
function noLines(state: FileChangeState, file: ChangedFile): string | null {
  const { change, error, loading } = state
  if (change === null) {
    return error ?? (loading ? 'Loading the diff...' : null)
  }
  if (change.binary) {
    return 'Binary file; there are no lines to show.'
  }
  if (change.too_large) {
    return `Too large to show here: over ${CHANGE_DIFF_LINES_MAX.toLocaleString('en')} lines or 256 KB.`
  }
  if (change.hunks.length === 0) {
    return file.status === 'renamed' ? 'Renamed without changing its lines.' : 'No line changes.'
  }
  return null
}

/** The picked file as a diff card: its path and counts, then its hunks with numbered lines. */
export function DiffCard({ file, state }: { file: ChangedFile; state: FileChangeState }) {
  const note = noLines(state, file)
  return (
    <section
      aria-label={`Diff of ${file.path}`}
      aria-busy={state.loading}
      className="overflow-hidden rounded-[10px] border border-border bg-code font-mono text-xs [font-variant-ligatures:none]"
    >
      <div className="flex items-center gap-2 border-b border-border bg-card px-3 py-2 font-sans text-muted-foreground">
        <FileCode aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-foreground">{file.path}</span>
        <ChangeCounts added={file.added} removed={file.removed} />
      </div>
      {note === null ? (
        <div className="overflow-x-auto py-0.5">
          <div className="w-max min-w-full">
            {state.change?.hunks.map((hunk, at) => (
              <Hunk key={at} hunk={hunk} status={state.change?.status ?? file.status} />
            ))}
          </div>
        </div>
      ) : (
        <p
          role={state.error === null ? 'status' : 'alert'}
          className="px-3 py-3 font-sans text-sm text-muted-foreground"
        >
          {note}
        </p>
      )}
    </section>
  )
}
