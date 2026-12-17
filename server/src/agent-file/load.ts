import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { formatBytes, oneLine, type ImportAgentFileInput, type Task } from '@seti/shared'
import { newAgentRoot } from '../agent-paths.js'
import { createAgentRoot, rootWorkFolder } from '../agent-root.js'
import { audit } from '../audit.js'
import { capabilityCache } from '../capabilities.js'
import { CLAUDE_HOME } from '../config.js'
import { now, tasks, type BackfillMessage } from '../db.js'
import { refuseUnderFloor } from '../disk-hold.js'
import { refuseDelegates } from '../ea-guard.js'
import { HttpError } from '../http.js'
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

/**
 * Writes the conversation where Claude Code resumes it for an agent working in `cwd`: a new
 * session file under the project folder of that folder, never over anything already there.
 */
function writeTranscript(entries: readonly TranscriptEntry[], sessionId: string, cwd: string): string {
  const dir = path.join(CLAUDE_HOME, 'projects', projectSlug(cwd))
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (fs.lstatSync(dir).isSymbolicLink()) {
    throw new HttpError(409, 'The project folder for the new agent is a link; Seti does not write through it')
  }
  const file = path.join(dir, `${sessionId}.jsonl`)
  const text = entries.map((entry) => JSON.stringify(placedEntry(entry, sessionId, cwd))).join('\n')
  fs.writeFileSync(file, `${text}\n`, { flag: 'wx', mode: 0o600 })
  return file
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
}

/** A new agent from a checked file: fresh folder, the target's defaults, an idle session. */
async function createMovedAgent(file: AgentFile, placed: Placed, workspaceId: string | undefined): Promise<Task> {
  const { manifest } = file
  const workspace = await startWorkspace(workspaceId)
  const root = createAgentRoot(placed.id)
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
    placed.history,
  )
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
    const transcript = writeTranscript(file.entries, sessionId, cwd)
    try {
      const history = await historyOf(sessionId)
      const task = await createMovedAgent(file, { id, cwd, sessionId, history }, input.workspace_id)
      await auditLoaded(task, file, staged.size, history.length)
      return task
    } catch (e) {
      fs.rmSync(transcript, { force: true })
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
    },
  })
}
