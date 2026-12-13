import { lineDiff, type ToolCall } from '@seti/shared'
import { FileCode } from 'lucide-react'
import { useMemo, type ReactElement } from 'react'
import { foldUnchanged, type DiffRow } from '@/lib/diff'
import { editStat } from '@/lib/tool-sentence'
import { inputString } from '@/lib/transcript'
import { cn } from '@/lib/utils'

const ROW: Record<DiffRow['kind'], string> = {
  same: 'text-muted-foreground',
  add: 'bg-diff-add/15 text-foreground',
  del: 'bg-diff-del/15 text-foreground',
  skip: 'bg-sidebar text-muted-foreground/80',
}

const MARK: Record<DiffRow['kind'], string> = { same: '', add: '+', del: '-', skip: '' }

/** The text an edit replaces and what it writes, from an Edit or a Write call. */
function sides(call: ToolCall): { before: string; after: string } | null {
  const after = inputString(call.input, 'new_string') ?? inputString(call.input, 'content')
  if (after === undefined) {
    return null
  }
  return { before: inputString(call.input, 'old_string') ?? '', after }
}

/** An edit as a diff card in the reading column: the file and its count, then the changed lines. */
export function EditDiff({
  call,
  path,
  fallback,
}: {
  call: ToolCall
  path: string
  fallback: ReactElement
}): ReactElement {
  const pair = useMemo(() => sides(call), [call])
  const rows = useMemo(
    () => (pair === null ? [] : foldUnchanged(lineDiff(pair.before, pair.after))).map((row, at) => ({ ...row, at })),
    [pair],
  )
  const stat = editStat(call)
  if (pair === null) {
    return fallback
  }
  return (
    <div
      className="overflow-hidden rounded-[10px] border border-border bg-code font-mono text-xs"
      data-testid="edit-diff"
    >
      <div className="flex items-center gap-2 border-b border-border bg-card px-3 py-1.5 font-sans text-muted-foreground">
        <FileCode aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-mono text-foreground">{path}</span>
        {stat !== null && (
          <span className="shrink-0 tabular-nums">
            <span className="text-diff-add">+{stat.added}</span> <span className="text-diff-del">-{stat.removed}</span>
          </span>
        )}
      </div>
      <div className="max-h-80 overflow-auto py-0.5">
        {rows.map((row) => (
          <div
            key={row.at}
            className={cn('grid grid-cols-[1.25rem_minmax(0,1fr)] px-2 leading-relaxed whitespace-pre', ROW[row.kind])}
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
