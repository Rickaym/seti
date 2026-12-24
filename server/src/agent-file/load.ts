import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_PROFILE_ID, formatBytes, oneLine, type ImportAgentFileInput, type Task } from '@seti/shared'
import { newAgentRoot } from '../agent-paths.js'
import { createAgentRoot, rootWorkFolder } from '../agent-root.js'
import { audit } from '../audit.js'
import { capabilityCache } from '../capabilities.js'
import { CLAUDE_HOME } from '../config.js'
import { now, tasks, type BackfillMessage } from '../db.js'
import { refuseUnderFloor } from '../disk-hold.js'
import { refuseDelegates } from '../ea-guard.js'
import { errorText } from '../error-text.js'
import { HttpError } from '../http.js'
import { redactImportedHistory } from '../output-scrub-task.js'
import { removeEmptyDir, removeOwnedDir } from '../owned-dirs.js'
import { sessionHistory } from '../runtimes/claude/session-history.js'
import { claudeStoredSessions } from '../runtimes/claude/stored-sessions.js'
import { placedEntry, type TranscriptEntry } from '../runtimes/claude/transcript-entries.js'
import { projectSlug } from '../sandbox-mounts.js'
import { agentMoves } from '../store/agent-moves.js'
import { agentRoots } from '../store/agent-roots.js'
import { contextPacks, taskContextPacks } from '../store/context.js'
import { removeStaged, stagedPath, stagedUpload } from '../uploads.js'
import { startWorkspace } from '../workspaces.js'
import { readAgentFile, type AgentFile } from './read.js'

/** What an import has made so far, so a failure takes all of it back. */
class Made {
  private transcript: string | null = null
  /** The project folder, when the import made it. */
  private project: string | null = null
  private root: string | null = null
  private row = false

  private readonly id: string

  constructor(id: string) {
    this.id = id
  }

  wrote(transcript: string, project: string | null): void {
    this.transcript = transcript
    this.project = project
  }

  rooted(root: string): void {
    this.root = root
  }

  saved(): void {
    this.row = true
  }

  /** Takes back the task row, the root and the session file, each step on its own. */
  async undo(): Promise<void> {
    const { root, transcript, project } = this
    const steps = [
      async () => (this.row ? tasks.remove(this.id) : undefined),
      async () => {
        const refusal = root === null ? null : await removeOwnedDir(root, 'agents', [])
        if (refusal !== null) {
          throw new Error(refusal)
        }
      },
      async () => {
        if (transcript !== null) {
          await fs.promises.rm(transcript, { force: true })
        }
        if (project !== null) {
          removeEmptyDir(project)
        }
      },
    ]
    for (const step of steps) {
      await step().catch((e: unknown) => {
        process.stderr.write(`agent file import ${this.id}: could not take back part of it: ${errorText(e)}\n`)
      })
    }
  }
}

/**
 * Writes the conversation where Claude Code resumes it for an agent working in `cwd`: a new
 * session file under the project folder of that folder, never over anything already there.
 */
function writeTranscript(entries: readonly TranscriptEntry[], sessionId: string, cwd: string, made: Made): void {
  const dir = path.join(CLAUDE_HOME, 'projects', projectSlug(cwd))
  const fresh = !fs.existsSync(dir)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (fs.lstatSync(dir).isSymbolicLink()) {
    throw new HttpError(409, 'The project folder for the new agent is a link; Seti does not write through it')
  }
  const file = path.join(dir, `${sessionId}.jsonl`)
  const text = entries.map((entry) => JSON.stringify(placedEntry(entry, sessionId, cwd))).join('\n')
  fs.writeFileSync(file, `${text}\n`, { flag: 'wx', mode: 0o600 })
  made.wrote(file, fresh ? dir : null)
}

/** The chat's first line on the new install: that the agent moved, and how much came along. */
function movedNote({ manifest }: AgentFile, at: string | null): BackfillMessage {
  const error =
    manifest.since === null
      ? 'Moved here from another Seti with its whole conversation. Its folder starts empty here.'
      : `Moved here from another Seti with its conversation since its compaction at ${manifest.since}; ` +
        'earlier messages stayed behind, and the agent knows them only through that summary. Its folder ' +
        'starts empty here.'
  return { body: { kind: 'seti', payload: { error, session: 'continued' } }, at }
}

/** The chat the new agent shows, read back through Claude Code's own session reader. */
async function historyOf(sessionId: string): Promise<BackfillMessage[]> {
  const history = sessionHistory(await claudeStoredSessions.getSessionMessages(sessionId))
  if (history.length === 0) {
    throw new HttpError(400, 'The agent file holds no conversation Claude Code can resume')
  }
  return history
}

interface Placed {
  id: string
  cwd: string
  sessionId: string
  history: BackfillMessage[]
  workspaceId: string | undefined
}

/** A new agent from a checked file: fresh folder, the target's defaults, an idle session. */
async function createMovedAgent(file: AgentFile, placed: Placed, made: Made): Promise<Task> {
  const { manifest } = file
  const workspace = await startWorkspace(placed.workspaceId)
  const root = createAgentRoot(placed.id)
  made.rooted(root)
  const title = oneLine(manifest.title).slice(0, 200)
  await tasks.insertImported(
    {
      id: placed.id,
      title,
      repo_id: null,
      cwd: placed.cwd,
      worktree: false,
      pr_urls: [],
      runtime: 'claude',
      workspace_id: workspace.id,
      session_id: placed.sessionId,
      source_session_id: null,
    },
    await redactImportedHistory(DEFAULT_PROFILE_ID, placed.history),
  )
  made.saved()
  await agentRoots.set(placed.id, root)
  const moved = { seti_version: manifest.seti_version, exported_at: manifest.exported_at, repos: manifest.repos }
  await agentMoves.add(placed.id, moved, now())
  await taskContextPacks.set(placed.id, await contextPacks.linkedByDefault())
  capabilityCache.prewarm(placed.cwd)
  const task = await tasks.get(placed.id)
  if (task === undefined) {
    throw new HttpError(500, 'The new agent was not saved')
  }
  return task
}

/**
 * Loads an agent file the user uploaded as a new agent that carries on the conversation. The
 * file is untrusted: only its checked conversation and plain facts reach the new agent.
 */
export async function importAgentFile(input: ImportAgentFileInput): Promise<Task> {
  refuseDelegates('load an agent from a file')
  const staged = stagedUpload(input.upload_id)
  if (staged === null) {
    throw new HttpError(404, 'Upload not found; choose the file again')
  }
  try {
    await refuseUnderFloor()
    const file = await readAgentFile(stagedPath(input.upload_id))
    const id = randomUUID()
    const sessionId = randomUUID()
    const cwd = rootWorkFolder(newAgentRoot(id))
    const made = new Made(id)
    try {
      writeTranscript(file.entries, sessionId, cwd, made)
      const history = await historyOf(sessionId)
      const noted = [movedNote(file, history[0]?.at ?? null), ...history]
      const placed = { id, cwd, sessionId, history: noted, workspaceId: input.workspace_id }
      const task = await createMovedAgent(file, placed, made)
      await auditLoaded(task, file, staged.size, history.length)
      return task
    } catch (e) {
      await made.undo()
      throw e
    }
  } finally {
    removeStaged(input.upload_id)
  }
}

async function auditLoaded(task: Task, file: AgentFile, bytes: number, messages: number): Promise<void> {
  await audit.record({
    actor: 'user',
    kind: 'task.imported_file',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Loaded agent "${task.title}" from an agent file (${formatBytes(bytes)})`,
    detail: {
      title: task.title,
      cwd: task.cwd,
      session_id: task.session_id,
      color: task.color,
      bytes,
      lines: file.entries.length,
      messages,
      repos: file.manifest.repos.map((repo) => repo.slug),
      from_seti_version: file.manifest.seti_version,
      part: file.manifest.part,
      ...(file.manifest.since === null ? {} : { since: file.manifest.since }),
    },
  })
}
