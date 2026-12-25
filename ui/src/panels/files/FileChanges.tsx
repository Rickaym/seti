import { FileDiff, GitBranch } from 'lucide-react'
import { useContext } from 'react'
import { Button } from '@/components/ui/button'
import { ChangeCounts } from '../diff/ChangeCounts'
import type { FileTarget } from './files-api'
import { PanelChanges, changeTarget } from './panel-changes'

export function FileDiffButton({ target }: { target: FileTarget }) {
  const panel = useContext(PanelChanges)
  if (!panel) {
    return null
  }
  const match = panel.byPath.get(`${target.root}/${target.path}`)
  return (
    match && (
      <Button
        variant="ghost"
        size="icon-sm"
        title="View diff"
        aria-label="View diff"
        onClick={() => {
          panel.openDiff(match.path)
        }}
      >
        <FileDiff />
      </Button>
    )
  )
}

export function BranchFooter() {
  const panel = useContext(PanelChanges)
  const changes = panel?.state.data?.changes
  if (!panel || !changes) {
    return null
  }
  const repo = panel.state.data?.clones.find((c) => c.id === changes.clone)
  return (
    <button
      type="button"
      className="focus-ring-inset flex h-9 shrink-0 items-center gap-2 border-t pointer-coarse:h-11 border-border px-3 text-meta text-muted-foreground hover:bg-accent hover:text-foreground"
      onClick={() => {
        panel.openDiff(null)
      }}
    >
      <GitBranch className="size-3.5 shrink-0" />
      <span className="truncate">
        {repo?.label} - {changes.branch ?? 'Detached HEAD'}
      </span>
      <span className="ml-auto shrink-0">
        {changes.files.length}
        {changes.truncated ? '+' : ''} changed
      </span>
      <ChangeCounts added={changes.added} removed={changes.removed} />
    </button>
  )
}

export function ChangedFiles({ onPick }: { onPick: (target: FileTarget) => void }) {
  const panel = useContext(PanelChanges)
  if (!panel) {
    return null
  }
  const { data, error, refresh } = panel.state
  const changes = data?.changes
  if (error !== null) {
    return (
      <div role="alert" className="flex-1 p-4 text-sm">
        {error}{' '}
        <Button variant="ghost" onClick={refresh}>
          Retry
        </Button>
      </div>
    )
  }
  const empty = changes ? 'No files changed.' : 'No repository found.'
  if (!changes || changes.files.length === 0) {
    return (
      <p role="status" className="flex-1 p-4 text-sm text-muted-foreground">
        {data === undefined ? 'Loading changes...' : empty}
      </p>
    )
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <p className="truncate px-3 py-2 text-meta text-muted-foreground">
        Compared with {changes.base ?? 'the last commit'}
        {changes.truncated && ` - Showing the first ${String(changes.files.length)} files`}
      </p>
      {changes.files.map((file) => {
        const deleted = file.status === 'deleted'
        const diff = () => {
          panel.openDiff(file.path)
        }
        return (
          <div key={file.path} className="flex items-center gap-2 px-2 hover:bg-accent">
            <button
              className="focus-ring-inset flex h-9 min-w-0 flex-1 items-center gap-2 px-1 text-ui pointer-coarse:h-11"
              type="button"
              title={file.path}
              onClick={
                deleted
                  ? diff
                  : () => {
                      onPick(changeTarget(changes.clone, file.path))
                    }
              }
            >
              <span aria-label={file.status} className="font-mono text-meta text-muted-foreground">
                {file.status.slice(0, 1).toUpperCase()}
              </span>
              <span className="truncate">{file.path}</span>
              <ChangeCounts className="ml-auto" added={file.added} removed={file.removed} />
            </button>
            <Button
              variant="ghost"
              size="icon-sm"
              title="View diff"
              aria-label={`View diff of ${file.path}`}
              onClick={diff}
            >
              <FileDiff />
            </Button>
          </div>
        )
      })}
    </div>
  )
}

export function ChangeMark({ root, path }: { root: string; path: string }) {
  const match = useContext(PanelChanges)?.byPath.get(`${root}/${path}`)
  return (
    match && (
      <span title={match.status} aria-hidden className="px-1 font-mono text-meta text-primary">
        {match.status.slice(0, 1).toUpperCase()}
      </span>
    )
  )
}
