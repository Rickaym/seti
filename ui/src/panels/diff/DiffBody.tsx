import type { ChangedFile, ChangeStatus, CloneChanges } from '@seti/shared'
import { GitBranch, FolderGit2, MessageSquareText, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Hint } from '@/components/Hint'
import { OptionSelect } from '@/components/OptionSelect'
import { VirtualList } from '@/components/VirtualList'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { DiffFocus } from '@/panels/tasks/agent-panel'
import { ChangeCounts } from './ChangeCounts'
import { DiffCard } from './DiffCard'
import { ReviewBar } from './ReviewBar'
import { useDiffFocus, wantedFile } from './diff-focus'
import { review, useReview } from './review-draft'
import type { AgentChangesState } from './useAgentChanges'
import { useFileChange } from './useFileChange'

const MARK: Record<ChangeStatus, { letter: string; word: string; tone: string }> = {
  added: { letter: 'A', word: 'added', tone: 'text-diff-add' },
  modified: { letter: 'M', word: 'modified', tone: 'text-muted-foreground' },
  deleted: { letter: 'D', word: 'deleted', tone: 'text-diff-del' },
  renamed: { letter: 'R', word: 'renamed', tone: 'text-muted-foreground' },
}

const ROW_PX = 34

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`

/** A note in place of the list: loading, a failure with Retry, or nothing to compare. */
function Note({ text, retry }: { text: string; retry?: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2 p-4 text-sm text-muted-foreground">
      <p role={retry === undefined ? 'status' : 'alert'}>{text}</p>
      {retry !== undefined && (
        <Button variant="outline" size="sm" onClick={retry}>
          <RotateCw />
          Retry
        </Button>
      )}
    </div>
  )
}

function Toolbar({ state, changes }: { state: AgentChangesState; changes: CloneChanges }) {
  const clones = state.data?.clones ?? []
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-2 border-b border-border px-3.5 py-2.5">
      {changes.branch !== null && (
        <span className="flex min-w-0 items-center gap-1.5 text-ui text-muted-foreground">
          <GitBranch className="size-3.5 shrink-0" />
          <span className="truncate">{changes.branch}</span>
        </span>
      )}
      {clones.length > 1 && (
        <OptionSelect
          size="sm"
          label="Repository"
          icon={<FolderGit2 className="size-3.5" />}
          value={changes.clone}
          choices={clones.map((clone) => ({ value: clone.id, label: clone.label }))}
          onChange={(clone) => {
            state.choose({ clone })
          }}
          className="max-w-40 min-w-24 rounded-control max-md:h-11"
        />
      )}
      <span className="text-sm text-muted-foreground">Against</span>
      {changes.base === null ? (
        <span className="text-sm">the last commit</span>
      ) : (
        <OptionSelect
          size="sm"
          label="Compare against"
          value={changes.base}
          choices={changes.bases.map((base) => ({ value: base, label: base }))}
          onChange={(base) => {
            state.choose({ clone: changes.clone, base })
          }}
          className="max-w-48 min-w-24 rounded-control max-md:h-11"
        />
      )}
      <span className="ml-auto flex items-center gap-2 text-ui text-muted-foreground tabular-nums">
        <ChangeCounts added={changes.added} removed={changes.removed} />
        <span>{plural(changes.files.length, 'file')}</span>
      </span>
    </div>
  )
}

interface FileRowProps {
  file: ChangedFile
  picked: boolean
  notes: number
  onPick: () => void
}

function FileRow({ file, picked, notes, onPick }: FileRowProps) {
  const mark = MARK[file.status]
  const noted = notes > 0 ? `, ${plural(notes, 'note')}` : ''
  const name = `${file.path}, ${mark.word}${noted}`
  return (
    <Hint text={file.old_path === null ? file.path : `${file.old_path} to ${file.path}`} slow>
      <button
        type="button"
        aria-label={name}
        aria-current={picked || undefined}
        onClick={onPick}
        className={cn(
          'focus-ring-inset flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-muted-foreground hover:bg-accent/60 hover:text-foreground max-md:h-11',
          picked && 'bg-accent text-foreground',
        )}
      >
        <span aria-hidden className={cn('w-3 shrink-0 font-mono text-meta font-semibold', mark.tone)}>
          {mark.letter}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-ui">{file.path}</span>
        {notes > 0 && (
          <span aria-hidden className="flex items-center gap-0.5 text-meta text-muted-foreground tabular-nums">
            <MessageSquareText className="size-3.5" />
            {notes}
          </span>
        )}
        <ChangeCounts added={file.added} removed={file.removed} />
      </button>
    </Hint>
  )
}

/** The notes on each file of the shown repository; a file gone from a full list marks its notes. */
function useNotesByPath(taskId: string, changes: CloneChanges): ReadonlyMap<string, number> {
  const { draft } = useReview(taskId)
  const here = draft.notes.filter((note) => note.clone === changes.clone)
  const listed = new Set(changes.files.map((file) => file.path))
  const gone = changes.truncated ? [] : here.filter((note) => !listed.has(note.path)).map((note) => note.id)
  const key = gone.join(' ')
  useEffect(() => {
    if (key !== '') {
      review.markChanged(taskId, new Map(key.split(' ').map((id) => [id, true])))
    }
  }, [taskId, key])
  const counts = new Map<string, number>()
  for (const note of here) {
    counts.set(note.path, (counts.get(note.path) ?? 0) + 1)
  }
  return counts
}

interface ChangesProps {
  taskId: string
  changes: CloneChanges
  root: string
  want: string | null
}

function Patch({ taskId, changes, root, file }: Omit<ChangesProps, 'want'> & { file: ChangedFile }) {
  const diff = useFileChange(taskId, { clone: changes.clone, base: changes.base ?? undefined }, file)
  return <DiffCard taskId={taskId} clone={{ id: changes.clone, root }} file={file} state={diff} />
}

/** Keep the requested file first. Bound concurrent patch reads even in a large checkout. */
function PatchStack({ taskId, changes, root, file }: Omit<ChangesProps, 'want'> & { file: ChangedFile }) {
  const [limit, setLimit] = useState(changes.files.length <= 3 ? 3 : 1)
  const files = [file, ...changes.files.filter((each) => each.path !== file.path)]
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
      {files.slice(0, limit).map((each) => (
        <Patch key={each.path} taskId={taskId} changes={changes} root={root} file={each} />
      ))}
      {files.length > limit && (
        <Button
          variant="outline"
          size="sm"
          className="w-full"
          onClick={() => {
            setLimit((n) => n + 3)
          }}
        >
          Show more diffs
        </Button>
      )}
    </div>
  )
}

/** The changed files, then the picked file's diff; the wanted or first file until one is picked. */
function Changes({ taskId, changes, root, want }: ChangesProps) {
  const [picked, setPicked] = useState<string | null>(null)
  const notes = useNotesByPath(taskId, changes)
  const file =
    changes.files.find((each) => each.path === picked) ?? wantedFile(changes.files, want) ?? changes.files[0] ?? null
  if (file === null) {
    const against = changes.base ?? 'the last commit'
    return <Note text={`No changes against ${against}.`} />
  }
  return (
    <>
      <VirtualList
        items={changes.files}
        itemKey={(each) => each.path}
        estimate={ROW_PX}
        label="Changed files"
        className="max-h-[40%] shrink-0 border-b border-border px-2 py-1.5"
      >
        {(each) => (
          <FileRow
            file={each}
            picked={each.path === file.path}
            notes={notes.get(each.path) ?? 0}
            onPick={() => {
              setPicked(each.path)
            }}
          />
        )}
      </VirtualList>
      {changes.truncated && (
        <p className="shrink-0 px-3.5 pt-2 text-xs text-muted-foreground">
          More files changed than the list holds; it shows the first {plural(changes.files.length, 'file')}.
        </p>
      )}
      <PatchStack key={file.path} taskId={taskId} changes={changes} root={root} file={file} />
    </>
  )
}

interface DiffBodyProps {
  taskId: string
  state: AgentChangesState
  /** The file the tab was opened on, picked until the user picks another. */
  focus: DiffFocus | null
}

function DiffContent({ taskId, state, focus }: DiffBodyProps) {
  const { data, error, refresh } = state
  const want = useDiffFocus(state, focus)
  if (data === undefined) {
    return error === null ? <Note text="Reading the changes..." /> : <Note text={error} retry={refresh} />
  }
  const { changes } = data
  if (changes === null) {
    return <Note text="The agent works in no repository yet, so there is nothing to compare." />
  }
  const root = data.clones.find((clone) => clone.id === changes.clone)?.path ?? changes.clone
  return (
    <div data-testid="diff-body" className="flex min-h-0 flex-1 flex-col">
      <Toolbar state={state} changes={changes} />
      <Changes
        key={`${changes.clone} ${changes.base ?? ''} ${String(focus?.seq ?? 0)}`}
        taskId={taskId}
        changes={changes}
        root={root}
        want={want}
      />
    </div>
  )
}

/** The Diff tab: what the agent changed against a base branch, then any notes waiting to be sent. */
export function DiffBody(props: DiffBodyProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DiffContent {...props} />
      <ReviewBar taskId={props.taskId} />
    </div>
  )
}
