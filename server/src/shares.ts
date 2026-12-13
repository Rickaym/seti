import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  canRender,
  type createShareInput,
  type FileShare,
  type Share,
  type ShareDiagramInput,
  type ShareHeld,
  type ShareLink,
  type ShareList,
} from '@seti/shared'
import type { z } from 'zod'
import { audit } from './audit.js'
import { now } from './db.js'
import { refuseAgent } from './ea-guard.js'
import { HttpError } from './http.js'
import { checked, fileContext, renderShare } from './share-content.js'
import { takeSnapshot } from './share-files.js'
import { shareSignal } from './share-signal.js'
import { shareRows, shareSettings, type RecentViews, type ShareListRow } from './store/shares.js'
import { requireTask } from './tasks.js'

const DAY_MS = 86_400_000

const WHAT = 'share files outside Seti'

/** A share's token: 32 random bytes, base64url; Seti stores only its hash. */
const newToken = () => randomBytes(32).toString('base64url')

export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex')

let enabledCache: boolean | null = null

/** Whether the Sharing switch in Settings is on; it starts off. */
export async function sharingEnabled(): Promise<boolean> {
  enabledCache ??= await shareSettings.enabled(now())
  return enabledCache
}

export async function setSharing(enabled: boolean): Promise<void> {
  refuseAgent('change sharing')
  await shareSettings.set(enabled, now())
  enabledCache = enabled
  await audit.record({
    actor: 'user',
    kind: 'system.sharing_changed',
    subject_type: 'system',
    summary: enabled ? 'Turned on public share links' : 'Turned off public share links',
    detail: { enabled },
  })
}

export async function requireSharing(): Promise<void> {
  refuseAgent(WHAT)
  if (!(await sharingEnabled())) {
    throw new HttpError(403, 'Sharing is off; turn it on in Settings, Sharing')
  }
}

const NO_VIEWS: RecentViews = { views: [], unfurls: [] }

export function heldOf(row: ShareListRow): ShareHeld | null {
  if (row.held_reason === null || row.held_at === null) {
    return null
  }
  return { reason: row.held_reason, sha256: row.held_sha256, findings: row.held_findings ?? [], at: row.held_at }
}

function toShare(row: ShareListRow, recent: RecentViews = NO_VIEWS): Share {
  return {
    id: row.id,
    task_id: row.task_id,
    task_title: row.task_title,
    root: row.root,
    path: row.path,
    name: row.name,
    kind: row.kind,
    size: row.size,
    assets: row.assets,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at,
    expires_at: row.expires_at,
    revoked_at: row.revoked_at,
    scan_override: row.scan_override,
    view_count: row.view_count,
    recent_views: recent.views,
    link_preview: row.link_preview,
    render: row.render,
    follow: row.follow,
    published_at: row.published_at,
    held: heldOf(row),
    unfurl_count: row.unfurl_count,
    recent_unfurls: recent.unfurls,
    preview: {
      label: row.preview_label ?? '',
      note: row.preview_note,
      error: row.preview_error,
      images: row.images,
      card: row.card,
    },
  }
}

export async function shareOf(id: string): Promise<Share> {
  const row = await shareRows.get(id)
  if (row === undefined) {
    throw new HttpError(404, 'No such share')
  }
  return toShare(row, (await shareRows.recentViews([id])).get(id))
}

const linkOf = (origin: string, token: string) => `${origin}/share/${token}`

/** Why a share serves nothing, whatever its file holds; null while it is open. */
export function shareEnded(
  row: Pick<ShareListRow, 'revoked_at' | 'expires_at'>,
  at: string,
): 'revoked' | 'expired' | null {
  if (row.revoked_at !== null) {
    return 'revoked'
  }
  return row.expires_at > at ? null : 'expired'
}

export async function openShare(id: string): Promise<ShareListRow> {
  const row = await shareRows.get(id)
  if (row === undefined || shareEnded(row, now()) !== null) {
    throw new HttpError(404, 'This share has ended; share the file again')
  }
  return row
}

export const shareDetail = (row: Pick<ShareListRow, 'id' | 'root' | 'path' | 'task_title'>) => ({
  share: row.id,
  title: row.task_title,
  root: row.root,
  path: row.path,
})

/** Snapshots a file and opens a link to it; the link comes back once and is never stored. */
export async function createShare(
  taskId: string,
  input: z.output<typeof createShareInput>,
  origin: string,
): Promise<ShareLink> {
  await requireSharing()
  const files = await fileContext(taskId)
  const at = now()
  await shareRows.purgeExpired(at)
  const snapshot = takeSnapshot(files, input.root, input.path)
  const render = canRender(snapshot.name)
  if ((await shareRows.openFor(taskId, input.root, snapshot.rel, at)) !== undefined) {
    throw new HttpError(409, `${snapshot.rel} is already shared; update it or make a new link`)
  }
  const override = checked(snapshot, input.allow_findings)
  const body = await renderShare(snapshot, input.diagrams)
  if ((await shareRows.openFor(taskId, input.root, snapshot.rel, now())) !== undefined) {
    throw new HttpError(409, `${snapshot.rel} is already shared; update it or make a new link`)
  }
  const token = newToken()
  const id = randomUUID()
  const expires = new Date(Date.parse(at) + input.expires_in_days * DAY_MS).toISOString()
  await shareRows.insert(
    {
      id,
      token_hash: tokenHash(token),
      task_id: taskId,
      root: input.root,
      path: snapshot.rel,
      real_path: snapshot.real,
      name: snapshot.name,
      kind: snapshot.kind,
      mime: snapshot.mime,
      created_at: at,
      updated_at: at,
      expires_at: expires,
      revoked_at: null,
      version: 1,
      view_count: 0,
      scan_override: override,
      link_preview: input.link_preview,
      render,
      unfurl_count: 0,
      follow: input.follow,
      published_at: at,
    },
    body,
  )
  const share = await shareOf(id)
  await audit.record({
    actor: 'user',
    kind: 'task.file_shared',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Shared ${snapshot.rel} of task "${files.task.title}" by public link until ${expires.slice(0, 10)}`,
    detail: {
      ...shareDetail(share),
      expires_at: expires,
      bytes: share.size,
      scan_override: override,
      render,
      follow: input.follow,
    },
  })
  shareSignal.changed(id)
  return { share, url: linkOf(origin, token) }
}

/** Republishes the same link with the file's content now, through every check again. */
export async function updateShare(
  id: string,
  allowFindings: boolean,
  diagrams: readonly ShareDiagramInput[] = [],
): Promise<Share> {
  await requireSharing()
  const row = await openShare(id)
  const snapshot = takeSnapshot(await fileContext(row.task_id), row.root, row.path)
  if (snapshot.real !== row.real_path) {
    throw new HttpError(409, `${row.path} now leads to another file; share that file on its own`)
  }
  const override = checked(snapshot, allowFindings)
  const fields = { name: snapshot.name, kind: snapshot.kind, mime: snapshot.mime, scan_override: override }
  const body = await renderShare(snapshot, diagrams)
  if (!(await shareRows.replace(id, { fields, body, at: now() }))) {
    throw new HttpError(404, 'This share has ended; share the file again')
  }
  const share = await shareOf(id)
  shareSignal.changed(id)
  await audit.record({
    actor: 'user',
    kind: 'task.share_updated',
    subject_type: 'task',
    subject_id: row.task_id,
    summary: `Updated the shared copy of ${row.path} of task "${row.task_title}" to version ${String(share.version)}`,
    detail: { ...shareDetail(row), version: share.version, bytes: share.size, scan_override: override },
  })
  return share
}

/** A new token for the share; the old link stops working at once. */
export async function rotateShare(id: string, origin: string): Promise<ShareLink> {
  await requireSharing()
  const row = await openShare(id)
  const token = newToken()
  if (!(await shareRows.rotate(id, tokenHash(token), now()))) {
    throw new HttpError(404, 'This share has ended; share the file again')
  }
  await audit.record({
    actor: 'user',
    kind: 'task.share_link_rotated',
    subject_type: 'task',
    subject_id: row.task_id,
    summary: `Made a new link for ${row.path} of task "${row.task_title}"; the old link stopped working`,
    detail: shareDetail(row),
  })
  return { share: await shareOf(id), url: linkOf(origin, token) }
}

/** Ends a share and drops its copy; revoking works with sharing off too. */
export async function revokeShare(id: string): Promise<Share> {
  refuseAgent(WHAT)
  const row = await shareRows.get(id)
  if (row === undefined) {
    throw new HttpError(404, 'No such share')
  }
  if (await shareRows.revoke(id, now())) {
    shareSignal.changed(id)
    await audit.record({
      actor: 'user',
      kind: 'task.share_revoked',
      subject_type: 'task',
      subject_id: row.task_id,
      summary: `Revoked the public link to ${row.path} of task "${row.task_title}"`,
      detail: shareDetail(row),
    })
  }
  return shareOf(id)
}

export async function revokeAllShares(): Promise<number> {
  refuseAgent(WHAT)
  const count = await shareRows.revokeAll(now())
  shareSignal.changed('')
  await audit.record({
    actor: 'user',
    kind: 'system.shares_revoked',
    subject_type: 'system',
    summary: `Revoked every public share link (${String(count)})`,
    detail: { count },
  })
  return count
}

export async function listShares(): Promise<ShareList> {
  refuseAgent(WHAT)
  await shareRows.purgeExpired(now())
  const rows = await shareRows.list()
  const views = await shareRows.recentViews(rows.map((row) => row.id))
  return { enabled: await sharingEnabled(), shares: rows.map((row) => toShare(row, views.get(row.id))) }
}

/** The open share of one file of a task, if any. */
export async function fileShare(taskId: string, root: string, path: string): Promise<FileShare> {
  refuseAgent(WHAT)
  await requireTask(taskId)
  const row = await shareRows.openFor(taskId, root, path, now())
  const views = row === undefined ? new Map<string, RecentViews>() : await shareRows.recentViews([row.id])
  return { enabled: await sharingEnabled(), share: row === undefined ? null : toShare(row, views.get(row.id)) }
}

/** Turns the link card on or off; off, a pasted link shows the file's name and nothing more. */
export async function setShareLinkPreview(id: string, on: boolean): Promise<Share> {
  await requireSharing()
  const row = await openShare(id)
  if (!(await shareRows.setLinkPreview(id, on, now()))) {
    throw new HttpError(404, 'This share has ended; share the file again')
  }
  await audit.record({
    actor: 'user',
    kind: 'task.share_link_preview',
    subject_type: 'task',
    subject_id: row.task_id,
    summary: `Turned ${on ? 'on' : 'off'} the link preview of ${row.path} of task "${row.task_title}"`,
    detail: { ...shareDetail(row), link_preview: on },
  })
  return shareOf(id)
}
