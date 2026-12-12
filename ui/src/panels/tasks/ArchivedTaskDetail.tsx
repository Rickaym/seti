import type { ArchivedTaskEntry } from '@seti/shared'
import { Archive, ArchiveRestore, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { apiDelete, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { BackButton, DetailHeader, DetailTitle } from '@/components/SplitPane'
import { useCalmLayout } from '@/components/theme/layout'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { useArchivedTranscript } from '@/hooks/useArchivedTranscript'
import { refreshTaskLists } from '@/hooks/useTasks'
import { useTranscriptBlocks } from '@/hooks/useTranscriptBlocks'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { prShortLabel } from '@/lib/pr-number'
import { navigate } from '@/lib/route'
import { relativeTime } from '@/lib/time'
import { toast } from '@/lib/toast'
import { FilesSplit, FilesToggle } from '@/panels/files/FilesSplit'
import { useFilesPane } from '@/panels/files/useFilesPane'
import { bytesLabel } from '@/panels/resources/format'
import { ArchivedPill } from '@/panels/tasks/StatusPill'
import { TranscriptPane } from '@/panels/tasks/TranscriptPane'
import { CalmArchivedHeader } from '@/panels/tasks/calm/CalmArchivedHeader'
import { CALM_COLUMN } from '@/panels/tasks/calm-classes'
import { restoreTask } from '@/panels/tasks/useArchive'
import { WorkspaceSelect } from '@/panels/tasks/workspaces/WorkspaceSelect'

const NONE = [] as const

function archiveSummary(task: ArchivedTaskEntry): string {
  const { archive } = task
  const by = archive.actor === 'system' ? 'by the auto-archive rule' : 'by you'
  const rows = `${String(archive.rows)} transcript ${archive.rows === 1 ? 'row' : 'rows'}`
  return `Archived ${relativeTime(archive.archived_at)} ${by}: ${rows}, ${bytesLabel(archive.table_bytes)} stored as ${bytesLabel(archive.stored_bytes)}.`
}

function worktreeNote(task: ArchivedTaskEntry): string | null {
  const removed = task.archive.worktrees.filter((worktree) => worktree.removed)
  const kept = task.archive.worktrees.filter((worktree) => !worktree.removed)
  const parts = [
    ...(removed.length === 0 ? [] : ['The worktree was removed to free disk; Restore checks its branch out again.']),
    ...kept.map((worktree) => `Kept ${worktree.dir}: ${worktree.kept_because ?? ''}.`),
  ]
  return parts.length === 0 ? null : parts.join(' ')
}

/** Where the agent's folders went: packed with their size, waiting with the reason, or nothing. */
function filesNote(task: ArchivedTaskEntry): string | null {
  const { files } = task.archive
  if (files === null) {
    return 'Its folders are being packed.'
  }
  if (files.state === 'pending') {
    return `Its folders wait to be packed: ${files.reason ?? 'the next sweep tries again'}.`
  }
  if (files.state === 'bundled') {
    return `Its folders are packed into ${bytesLabel(files.bytes)}; Restore unpacks them.`
  }
  return files.bytes > 0 ? `Its uncommitted changes are saved in ${bytesLabel(files.bytes)} of patches.` : null
}

/** An archived agent, read-only: its transcript comes from the archive, with Restore and Delete. */
export function ArchivedTaskDetail({ task }: { task: ArchivedTaskEntry }) {
  const confirm = useConfirm()
  const transcript = useArchivedTranscript(task.id)
  const blocks = useTranscriptBlocks(task.id)
  const [restoring, setRestoring] = useState(false)
  const note = [worktreeNote(task), filesNote(task)].filter((part) => part !== null).join(' ')
  const files = useFilesPane(task.id)
  const [calm] = useCalmLayout()

  const restore = async () => {
    setRestoring(true)
    await restoreTask(task)
    setRestoring(false)
  }

  const remove = async () => {
    const kept = task.archive.worktrees.some((worktree) => !worktree.removed)
      ? ' Its kept worktree is removed too.'
      : ''
    const packed = (task.archive.files?.path ?? null) === null ? '' : ' Its packed folders are deleted too.'
    const message = `Delete "${task.title}" for good? Its archived transcript cannot be restored.${kept}${packed}`
    if (!(await confirm({ title: 'Delete agent', message, confirmLabel: 'Delete', variant: 'destructive' }))) {
      return
    }
    try {
      await apiDelete(`/tasks/${task.id}`)
      navigate('agents')
      refreshTaskLists()
    } catch (e) {
      toast.error(errorText(e))
    }
  }

  const meta = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <Hint slow text={task.cwd}>
        <span className="truncate">
          {task.repos.length > 0 ? task.repos.map((repo) => repo.slug).join(', ') : task.cwd}
        </span>
      </Hint>
      {task.pr_urls.map((url) => (
        <a
          key={url}
          href={url}
          target="_blank"
          rel="noreferrer"
          className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:items-center"
        >
          {prShortLabel(url, task.repo_slug)}
        </a>
      ))}
      <WorkspaceSelect task={task} />
    </div>
  )
  const actions = (
    <>
      <FilesToggle pane={files} />
      <Hint text="Bring the agent back: its transcript, PR updates and group chat">
        <Button
          size="sm"
          disabled={restoring}
          className="calm:rounded-lg calm:border calm:border-input calm:bg-transparent calm:text-foreground calm:hover:bg-accent calm:pointer-coarse:h-11"
          onClick={() => void restore()}
        >
          <ArchiveRestore />
          {restoring ? 'Restoring...' : 'Restore'}
        </Button>
      </Hint>
      <Hint text="Delete agent">
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Delete agent"
          className="calm:rounded-lg"
          onClick={() => void remove()}
        >
          <Trash2 />
        </Button>
      </Hint>
    </>
  )
  return (
    <FilesSplit taskId={task.id} pane={files} readOnly>
      <div {...(calm ? agentColorAttr(task.color) : {})} className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
        {calm ? (
          <>
            <CalmArchivedHeader task={task} actions={actions} />
            <div className="shrink-0 border-b border-border px-[1.375rem] py-2 max-md:px-3">{meta}</div>
          </>
        ) : (
          <DetailHeader actions={actions}>
            <div className="flex items-center gap-2">
              <BackButton section="agents" label="agents" />
              <DetailTitle>{task.title}</DetailTitle>
              <ArchivedPill />
            </div>
            {meta}
          </DetailHeader>
        )}
        <div
          role="status"
          aria-label="Archived agent"
          className="flex shrink-0 items-start gap-2 border-b border-border bg-muted/50 px-5 py-2 text-xs text-muted-foreground max-md:px-3 calm:gap-2.5 calm:bg-secondary/60 calm:py-2.5 calm:text-ui"
        >
          <Archive className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {archiveSummary(task)} Read-only until restored. {note}
          </span>
        </div>
        <TranscriptPane
          taskId={task.id}
          stream={transcript}
          rewinds={NONE}
          running={false}
          subtasks={NONE}
          blocks={blocks}
          contentClassName={CALM_COLUMN}
          load={{ pending: !transcript.loaded, failed: transcript.failed, onRetry: transcript.retry }}
        >
          {transcript.loaded && transcript.messages.length === 0 && (
            <p className="text-sm text-muted-foreground">The transcript is empty.</p>
          )}
        </TranscriptPane>
        <p className="mx-8 mb-4.5 hidden shrink-0 items-center gap-2.5 rounded-[14px] bg-accent px-4 py-3 text-sm text-muted-foreground calm:flex max-md:mx-2.5 max-md:mb-2 md:mx-auto md:w-[calc(100%-4rem)] md:max-w-180">
          <Archive aria-hidden className="size-4 shrink-0" />
          Restore to continue: Seti brings back its work and resumes the session.
        </p>
      </div>
    </FilesSplit>
  )
}
