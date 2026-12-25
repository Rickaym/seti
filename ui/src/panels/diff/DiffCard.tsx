import { CHANGE_DIFF_LINES_MAX, type ChangedFile } from '@seti/shared'
import { FolderOpen, FileCode } from 'lucide-react'
import { useContext } from 'react'
import { Button } from '@/components/ui/button'
import { PanelChanges, changeTarget } from '../files/panel-changes'
import { ChangeCounts } from './ChangeCounts'
import { DiffLines } from './DiffLines'
import type { FileChangeState } from './useFileChange'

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

/** The picked file as a diff card: its path and counts, then its hunks, whose lines take notes. */
export function DiffCard({
  taskId,
  clone,
  file,
  state,
}: {
  taskId: string
  /** The repository's id and its folder as the agent names it. */
  clone: { id: string; root: string }
  file: ChangedFile
  state: FileChangeState
}) {
  const panel = useContext(PanelChanges)
  const note = noLines(state, file)
  return (
    <section
      aria-label={`Diff of ${file.path}`}
      aria-busy={state.loading}
      className="overflow-hidden rounded-lg border border-border bg-code font-mono text-xs [font-variant-ligatures:none]"
    >
      <div className="flex items-center gap-2 border-b border-border bg-card px-3 py-2 font-sans text-muted-foreground">
        <FileCode aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-mono text-ui text-foreground">{file.path}</span>
        <ChangeCounts added={file.added} removed={file.removed} />
        {panel !== null && file.status !== 'deleted' && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Open in Files"
            title="Open in Files"
            onClick={() => {
              panel.openFile(changeTarget(clone.id, file.path))
            }}
          >
            <FolderOpen />
          </Button>
        )}
      </div>
      {note === null && state.change !== null ? (
        <DiffLines
          key={`${clone.id} ${file.path}`}
          taskId={taskId}
          place={{ clone: clone.id, root: clone.root, path: file.path }}
          change={state.change}
        />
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
