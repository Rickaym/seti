import type { ChangedFile, ChangeStatus, CloneChanges } from '@seti/shared'
import { FolderGit2, RotateCw } from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { OptionSelect } from '@/components/OptionSelect'
import { VirtualList } from '@/components/VirtualList'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { DiffFocus } from '@/panels/tasks/agent-panel'
import { ChangeCounts } from './ChangeCounts'
import { DiffCard } from './DiffCard'
import { useDiffFocus, wantedFile } from './diff-focus'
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
          className="max-w-40 min-w-24 rounded-[9px] max-md:h-11"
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
          className="max-w-48 min-w-24 rounded-[9px] max-md:h-11"
        />
      )}
      <span className="ml-auto flex items-center gap-2 text-[13px] text-muted-foreground tabular-nums">
        <ChangeCounts added={changes.added} removed={changes.removed} />
        <span>{plural(changes.files.length, 'file')}</span>
      </span>
    </div>
  )
}

function FileRow({ file, picked, onPick }: { file: ChangedFile; picked: boolean; onPick: () => void }) {
  const mark = MARK[file.status]
  const name = `${file.path}, ${mark.word}`
  return (
    <Hint text={file.old_path === null ? file.path : `${file.old_path} to ${file.path}`} slow>
      <button
        type="button"
        aria-label={name}
        aria-current={picked || undefined}
        onClick={onPick}
        className={cn(
          'focus-ring-inset flex h-[2.125rem] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-muted-foreground hover:bg-accent/60 hover:text-foreground max-md:h-11',
          picked && 'bg-accent text-foreground',
        )}
      >
        <span aria-hidden className={cn('w-3 shrink-0 font-mono text-[11px] font-semibold', mark.tone)}>
          {mark.letter}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{file.path}</span>
        <ChangeCounts added={file.added} removed={file.removed} />
      </button>
    </Hint>
  )
}

/** The changed files, then the picked file's diff; the wanted or first file until one is picked. */
function Changes({ taskId, changes, want }: { taskId: string; changes: CloneChanges; want: string | null }) {
  const [picked, setPicked] = useState<string | null>(null)
  const file =
    changes.files.find((each) => each.path === picked) ?? wantedFile(changes.files, want) ?? changes.files[0] ?? null
  const diff = useFileChange(taskId, { clone: changes.clone, base: changes.base ?? undefined }, file)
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
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <DiffCard file={file} state={diff} />
      </div>
    </>
  )
}

/** The Diff tab: what the agent changed against a base branch, one repository at a time. */
export function DiffBody({
  taskId,
  state,
  focus,
}: {
  taskId: string
  state: AgentChangesState
  /** The file the tab was opened on, picked until the user picks another. */
  focus: DiffFocus | null
}) {
  const { data, error, refresh } = state
  const want = useDiffFocus(state, focus)
  if (data === undefined) {
    return error === null ? <Note text="Reading the changes..." /> : <Note text={error} retry={refresh} />
  }
  const { changes } = data
  if (changes === null) {
    return <Note text="The agent works in no repository yet, so there is nothing to compare." />
  }
  return (
    <div data-testid="diff-body" className="flex min-h-0 flex-1 flex-col">
      <Toolbar state={state} changes={changes} />
      <Changes
        key={`${changes.clone} ${changes.base ?? ''} ${String(focus?.seq ?? 0)}`}
        taskId={taskId}
        changes={changes}
        want={want}
      />
    </div>
  )
}
