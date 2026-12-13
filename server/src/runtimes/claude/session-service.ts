import type {
  ForkSessionOptions,
  ForkSessionResult,
  ListSessionsOptions,
  SDKSessionInfo,
  SessionMessage,
} from '@anthropic-ai/claude-agent-sdk'
import {
  oneLine,
  type ClaudeSession,
  type ClaudeSessionDetail,
  type ClaudeSessionPage,
  type ImportSessionRequest,
  type SessionImportResult,
  type SessionListQuery,
  type SuggestedPr,
  type Task,
} from '@seti/shared'
import { errorText } from '../../error-text.js'
import type { OpenPr } from '../../github.js'
import { HttpError } from '../../http.js'
import type { ImportedTaskInput } from '../../tasks.js'
import { sessionHistory, sessionPrs, sessionSpan } from './session-history.js'

interface SessionSdk {
  listSessions: (options: ListSessionsOptions) => Promise<SDKSessionInfo[]>
  getSessionInfo: (sessionId: string) => Promise<SDKSessionInfo | undefined>
  getSessionMessages: (sessionId: string) => Promise<SessionMessage[]>
  forkSession: (sessionId: string, options: ForkSessionOptions) => Promise<ForkSessionResult>
}

export interface SessionDeps {
  sdk: SessionSdk
  /** The GitHub repositories the git remotes of a session's folder name; none outside git. */
  remoteSlugs: (dir: string) => Promise<string[]>
  openPrs: () => Promise<OpenPr[]>
  /** Session ids Seti already owns, as import sources or as the sessions its tasks resume. */
  knownSessions: () => Promise<Set<string>>
  exists: (dir: string) => boolean
  createTask: (input: ImportedTaskInput) => Promise<Task>
  /** Titles an import from the session's summary or first prompt, as the planner does. */
  title?: (text: string) => Promise<string>
  now?: () => number
}

const REMOTE_TTL_MS = 60_000
const TITLE_MAX = 120

/** The most recently updated open PR of the repository `slug` whose head branch is `branch`. */
export function suggestPr(slug: string | null, branch: string | null, prs: readonly OpenPr[]): SuggestedPr | null {
  if (slug === null || branch === null || branch === 'HEAD') {
    return null
  }
  const wanted = slug.toLowerCase()
  const pr = prs.find((candidate) => candidate.repo_slug.toLowerCase() === wanted && candidate.head_ref === branch)
  return pr
    ? {
        url: pr.url,
        key: pr.key,
        number: pr.number,
        title: pr.title,
        ci: pr.ci,
        unresolved_threads: pr.unresolved_threads,
      }
    : null
}

/** Every PR the session created, then the open PR of its branch when it did not create that one. */
export const defaultPrs = (created: readonly string[], suggested: SuggestedPr | null): string[] => [
  ...new Set(suggested ? [...created, suggested.url] : created),
]

export function sessionTitle(info: SDKSessionInfo): string {
  const text = [info.customTitle, info.summary, info.firstPrompt, info.sessionId]
    .map((candidate) => oneLine(candidate ?? ''))
    .find((candidate) => candidate !== '')
  const title = text ?? info.sessionId
  return title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 3).trimEnd()}...` : title
}

const iso = (ms: number | undefined) => (ms === undefined ? null : new Date(ms).toISOString())

function matchesQuery(info: SDKSessionInfo, needle: string): boolean {
  if (needle === '') {
    return true
  }
  const haystack = [sessionTitle(info), info.cwd, info.gitBranch, info.sessionId, info.tag]
  return haystack.some((field) => field?.toLowerCase().includes(needle) === true)
}

export function createSessionService(deps: SessionDeps) {
  const clock = deps.now ?? Date.now
  const remoteCache = new Map<string, { at: number; slug: string | null }>()
  const importing = new Set<string>()

  /** The repository the session's folder is a checkout of, by its first GitHub remote. */
  async function slugOf(info: SDKSessionInfo): Promise<string | null> {
    const cwd = info.cwd ?? null
    if (cwd === null || !deps.exists(cwd)) {
      return null
    }
    const cached = remoteCache.get(cwd)
    if (cached && clock() - cached.at < REMOTE_TTL_MS) {
      return cached.slug
    }
    const slug = (await deps.remoteSlugs(cwd).catch(() => []))[0] ?? null
    remoteCache.set(cwd, { at: clock(), slug })
    return slug
  }

  function toRow(info: SDKSessionInfo, slug: string | null, prs: readonly OpenPr[]): ClaudeSession {
    const cwd = info.cwd ?? null
    const branch = info.gitBranch ?? null
    return {
      id: info.sessionId,
      title: sessionTitle(info),
      cwd,
      git_branch: branch,
      created_at: iso(info.createdAt),
      last_modified: new Date(info.lastModified).toISOString(),
      size: info.fileSize ?? null,
      cwd_exists: cwd !== null && deps.exists(cwd),
      repo_slug: slug,
      suggested_pr: suggestPr(slug, branch, prs),
    }
  }

  /** Rows for these sessions; the PR cache is read once and only when a row can use it. */
  async function toRows(infos: readonly SDKSessionInfo[]): Promise<ClaudeSession[]> {
    const slugs = await Promise.all(infos.map(slugOf))
    const needsPrs = infos.some((info, i) => info.gitBranch !== undefined && slugs[i] !== null)
    const prs = needsPrs ? await deps.openPrs() : []
    return infos.map((info, i) => toRow(info, slugs[i] ?? null, prs))
  }

  async function requireInfo(sessionId: string): Promise<SDKSessionInfo> {
    const info = await deps.sdk.getSessionInfo(sessionId)
    if (!info) {
      throw new HttpError(404, 'Session not found')
    }
    return info
  }

  async function list(query: SessionListQuery): Promise<ClaudeSessionPage> {
    const known = await deps.knownSessions()
    const needle = query.q?.toLowerCase() ?? ''
    const matching = (await deps.sdk.listSessions({ includeProgrammatic: false }))
      .filter((info) => !known.has(info.sessionId) && matchesQuery(info, needle))
      .sort((a, b) => b.lastModified - a.lastModified)
    const page = matching.slice(query.offset, query.offset + query.limit)
    return { sessions: await toRows(page), total: matching.length }
  }

  async function detail(sessionId: string): Promise<ClaudeSessionDetail> {
    const info = await requireInfo(sessionId)
    const raw = await deps.sdk.getSessionMessages(sessionId)
    const prs = sessionPrs(raw, sessionHistory(raw))
    const [row] = await toRows([info])
    if (!row) {
      throw new HttpError(404, 'Session not found')
    }
    const span = sessionSpan(raw)
    return {
      ...row,
      message_count: raw.length,
      first_at: span.first ?? row.created_at,
      last_at: span.last ?? row.last_modified,
      created_prs: prs.created,
      mentioned_prs: prs.mentioned,
      default_pr_urls: defaultPrs(prs.created, row.suggested_pr),
    }
  }

  function target(info: SDKSessionInfo): string {
    const cwd = info.cwd ?? null
    if (cwd === null || !deps.exists(cwd)) {
      throw new HttpError(400, 'The session directory no longer exists on this machine')
    }
    return cwd
  }

  /** Claude Code's own title or summary stays; a session with only a prompt gets a planned one. */
  async function importTitle(info: SDKSessionInfo): Promise<string> {
    const named = [info.customTitle, info.summary].some((candidate) => (candidate?.trim() ?? '') !== '')
    const prompt = info.firstPrompt?.trim() ?? ''
    return named || prompt === '' || deps.title === undefined ? sessionTitle(info) : deps.title(prompt)
  }

  async function importFresh(info: SDKSessionInfo, input: ImportSessionRequest): Promise<Task> {
    const cwd = target(info)
    const raw = await deps.sdk.getSessionMessages(info.sessionId)
    const history = sessionHistory(raw)
    const title = input.title ?? (await importTitle(info))
    let prUrls = input.pr_urls
    if (prUrls === undefined) {
      const branch = info.gitBranch ?? null
      const slug = branch === null ? null : await slugOf(info)
      const suggested = slug === null ? null : suggestPr(slug, branch, await deps.openPrs())
      prUrls = defaultPrs(sessionPrs(raw, history).created, suggested)
    }
    const fork = await deps.sdk.forkSession(info.sessionId, { title })
    return deps.createTask({
      title,
      cwd,
      pr_urls: prUrls,
      session_id: fork.sessionId,
      source_session_id: info.sessionId,
      history,
      ...(input.workspace_id === undefined ? {} : { workspace_id: input.workspace_id }),
    })
  }

  /** Forks the session so the terminal copy is never written by Seti, then creates its task. */
  async function importSession(sessionId: string, input: ImportSessionRequest): Promise<Task> {
    if (importing.has(sessionId)) {
      throw new HttpError(409, 'Session is already imported')
    }
    importing.add(sessionId)
    try {
      if ((await deps.knownSessions()).has(sessionId)) {
        throw new HttpError(409, 'Session is already imported')
      }
      return await importFresh(await requireInfo(sessionId), input)
    } finally {
      importing.delete(sessionId)
    }
  }

  async function importMany(
    items: readonly (ImportSessionRequest & { session_id: string })[],
  ): Promise<SessionImportResult[]> {
    const results: SessionImportResult[] = []
    for (const { session_id, ...input } of items) {
      try {
        const task = await importSession(session_id, input)
        results.push({ session_id, task_id: task.id, error: null })
      } catch (e) {
        results.push({ session_id, task_id: null, error: errorText(e) })
      }
    }
    return results
  }

  return { list, detail, importSession, importMany }
}
