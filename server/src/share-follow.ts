import type { HeldShare, Share, ShareHeld } from '@seti/shared'
import { audit } from './audit.js'
import { now } from './db.js'
import { HttpError } from './http.js'
import { fileContext, findingsDetail, renderShare } from './share-content.js'
import { takeSnapshot, type Snapshot } from './share-files.js'
import { shareSignal } from './share-signal.js'
import { heldOf, openShare, requireSharing, shareDetail, shareOf, sharingEnabled } from './shares.js'
import { shareRows, type ShareListRow } from './store/shares.js'

/** What one check of a followed file did. */
export type RefreshOutcome = 'unchanged' | 'published' | 'held' | 'skipped'

type Read = { snapshot: Snapshot } | { problem: string }

async function readFile(row: ShareListRow): Promise<Read> {
  try {
    return { snapshot: takeSnapshot(await fileContext(row.task_id), row.root, row.path) }
  } catch (e) {
    return { problem: e instanceof HttpError ? e.message : `${row.path} could not be read` }
  }
}

/** Why a readable file is no longer the one the link shares, or null when it still is. */
function changeProblem(row: ShareListRow, snapshot: Snapshot): string | null {
  if (snapshot.real !== row.real_path) {
    return `${row.path} now leads to another file`
  }
  if (snapshot.kind !== row.kind || snapshot.mime !== row.mime) {
    return `${row.path} is now another type of file`
  }
  return null
}

/** The reason as a clause about the file, since every place that shows it names the file first. */
const aboutIt = (row: ShareListRow, reason: string) =>
  reason.startsWith(`${row.path} `) ? `it ${reason.slice(row.path.length + 1)}` : reason

async function holdBack(row: ShareListRow, found: Omit<ShareHeld, 'at'>): Promise<RefreshOutcome> {
  const held = { ...found, reason: aboutIt(row, found.reason) }
  if (row.held_reason === held.reason && row.held_sha256 === held.sha256) {
    return 'unchanged'
  }
  if (!(await shareRows.hold(row.id, { ...held, at: now() }))) {
    return 'skipped'
  }
  await audit.record({
    actor: 'system',
    kind: 'task.share_refresh_held',
    subject_type: 'task',
    subject_id: row.task_id,
    summary: `${row.path} of task "${row.task_title}" changed and was not published: ${held.reason}`,
    detail: { ...shareDetail(row), reason: held.reason, lines: held.findings.map((finding) => String(finding.line)) },
  })
  return 'held'
}

async function publish(row: ShareListRow, snapshot: Snapshot, override: boolean): Promise<boolean> {
  const fields = { name: snapshot.name, kind: snapshot.kind, mime: snapshot.mime, scan_override: override }
  const body = await renderShare(snapshot, [])
  return shareRows.replace(row.id, { fields, body, at: now(), following: true })
}

/** Holds, publishes or leaves the link as it is, for a snapshot of its file just taken. */
async function settle(row: ShareListRow, read: Read): Promise<RefreshOutcome> {
  if ('problem' in read) {
    return holdBack(row, { reason: read.problem, sha256: null, findings: [] })
  }
  const { snapshot } = read
  const problem = changeProblem(row, snapshot)
  if (problem !== null) {
    return holdBack(row, { reason: problem, sha256: snapshot.sha256, findings: [] })
  }
  if (snapshot.sha256 === row.sha256) {
    if (row.held_at !== null) {
      await shareRows.clearHeld(row.id)
    }
    return 'unchanged'
  }
  if (snapshot.findings.length > 0) {
    return holdBack(row, { reason: findingsDetail(snapshot), sha256: snapshot.sha256, findings: snapshot.findings })
  }
  if (!(await publish(row, snapshot, false))) {
    return 'skipped'
  }
  const share = await shareOf(row.id)
  await audit.record({
    actor: 'system',
    kind: 'task.share_refreshed',
    subject_type: 'task',
    subject_id: row.task_id,
    summary: `Published a change of ${row.path} of task "${row.task_title}" to its link, version ${String(share.version)}`,
    detail: { ...shareDetail(row), version: share.version, bytes: share.size },
  })
  return 'published'
}

const followed = (row: ShareListRow | undefined, at: string): row is ShareListRow =>
  row !== undefined && row.follow && row.revoked_at === null && row.expires_at > at

/**
 * Checks a followed file once: a clean change replaces what the link serves; findings, a failed
 * limit or a file that is gone or changed type are held, and the link keeps its last clean one.
 */
export async function refreshShare(id: string): Promise<RefreshOutcome> {
  const row = await shareRows.get(id)
  if (!followed(row, now()) || !(await sharingEnabled())) {
    return 'skipped'
  }
  return settle(row, await readFile(row))
}

/**
 * Publishes the held version the user reviewed, with its findings, as allowing them at creation
 * does. A file that changed again since is checked anew and the request refused, so the user
 * sees the new version's findings first.
 */
export async function publishHeld(id: string, sha256: string): Promise<Share> {
  await requireSharing()
  const row = await openShare(id)
  if (!row.follow || row.held_sha256 !== sha256 || row.held_findings === null || row.held_findings.length === 0) {
    throw new HttpError(409, `This change of ${row.path} is no longer held; open the share to see what is`)
  }
  const read = await readFile(row)
  if (!('snapshot' in read) || read.snapshot.sha256 !== sha256 || changeProblem(row, read.snapshot) !== null) {
    await settle(row, read)
    throw new HttpError(409, `${row.path} changed again since you looked; review it now`)
  }
  if (!(await publish(row, read.snapshot, true))) {
    throw new HttpError(404, 'This share has ended; share the file again')
  }
  const share = await shareOf(id)
  await audit.record({
    actor: 'user',
    kind: 'task.share_updated',
    subject_type: 'task',
    subject_id: row.task_id,
    summary: `Published a held change of ${row.path} of task "${row.task_title}" with its secret scan findings`,
    detail: { ...shareDetail(row), version: share.version, bytes: share.size, scan_override: true },
  })
  return share
}

/** Lets the link follow its file or freezes it; turned on, the file is checked at once. */
export async function setShareFollow(id: string, on: boolean): Promise<Share> {
  await requireSharing()
  const row = await openShare(id)
  if (!(await shareRows.setFollow(id, on, now()))) {
    throw new HttpError(404, 'This share has ended; share the file again')
  }
  shareSignal.changed(id)
  await audit.record({
    actor: 'user',
    kind: 'task.share_follow',
    subject_type: 'task',
    subject_id: row.task_id,
    summary: on
      ? `Set the link to ${row.path} of task "${row.task_title}" to follow the file`
      : `Froze the link to ${row.path} of task "${row.task_title}" at version ${String(row.version)}`,
    detail: { ...shareDetail(row), follow: on },
  })
  return shareOf(id)
}

/** The held changes Requests lists, of one agent or all. */
export async function heldShares(taskId?: string): Promise<HeldShare[]> {
  return (await shareRows.held(now(), taskId)).flatMap((row) => {
    const held = heldOf(row)
    const { id, task_id, task_title, path, name } = row
    return held === null ? [] : [{ id, task_id, task_title, path, name, held }]
  })
}
