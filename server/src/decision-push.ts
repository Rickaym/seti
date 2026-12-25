import { createHash, randomUUID } from 'node:crypto'
import { DEFAULT_NOTIFY_SCOPE, hearsWorkspace, type NotificationPayload, type NotifyScope } from '@seti/shared'
import { inBackground } from './background.js'
import { sql } from './db.js'
import { HttpError } from './http.js'
import { pageFocused } from './presence.js'
import { deliverAll, topicOf } from './push-send.js'
import { notifyScopes, pushDevices, type PushRecipient } from './store/notifications.js'

interface Decision {
  key: string
  task_id: string
  title: string
  workspace_id: string
  created_at: string
  muted: boolean
  eligible: boolean
}

const grace = 20_000
const lifetime = 12 * 60 * 60 * 1000
const tagOf = (key: string) => `decision-${createHash('sha256').update(key).digest('base64url')}`

/** Matches noticeItems without loading commands, secrets, file contents or request digests. */
async function pending(at: number, taskId?: string) {
  const now = new Date(at).toISOString()
  return sql<Decision[]>`
 WITH decisions AS (
 SELECT 'permission:' || id AS key, task_id, created_at FROM permission_request WHERE state='pending'
 UNION ALL SELECT 'change:' || id, task_id, created_at FROM change_request WHERE state='pending' AND expires_at > ${now}
 UNION ALL SELECT 'share:' || id || ':' || held_at, task_id, held_at FROM share
 WHERE held_at IS NOT NULL AND revoked_at IS NULL AND expires_at > ${now}
 UNION ALL SELECT 'questions:' || q.group_id,q.task_id,min(q.created_at) FROM question q JOIN task a ON a.id=q.task_id
 WHERE q.status='open' AND (a.status <> 'running' OR q.kind='secret' OR q.server IS NOT NULL OR NOT starts_with(q.tool_use_id,'ask_question:'))
 GROUP BY q.task_id,q.group_id)
 SELECT d.*,t.title,t.workspace_id,t.notifications_muted AS muted,
 d.created_at >= (SELECT applied_at FROM schema_migration WHERE name='decision_push') AS eligible
 FROM decisions d JOIN task t ON t.id=d.task_id
 WHERE t.archived_at IS NULL AND (${taskId ?? null}::text IS NULL OR t.id=${taskId ?? null})`
}

export async function seeDecision(tag: string, opened: boolean, device?: string) {
  const at = Date.now()
  if (tag.startsWith('decision-')) {
    await sql`INSERT INTO decision_push(tag,device_id,due_at,seen_at) VALUES(${tag},'',${at},${at})
 ON CONFLICT(tag,device_id) DO NOTHING`
  }
  await sql`UPDATE decision_push SET seen_at=COALESCE(seen_at,${at}),
 opened_at=CASE WHEN ${opened} AND device_id=${device ?? null} THEN ${at} ELSE opened_at END WHERE tag=${tag}`
}

/** Stopping a turn acknowledges its open question groups even before their first push. */
export async function acknowledgeQuestions(groups: ReadonlySet<string>) {
  for (const group of groups) {
    await seeDecision(tagOf(`questions:${group}`), false)
  }
}

function allowed(scope: NotifyScope, item: Decision) {
  return (
    !item.muted && scope.requests !== false && (scope.all_requests === true || hearsWorkspace(scope, item.workspace_id))
  )
}

function payload(tag: string, title: string, test = false): NotificationPayload {
  return {
    title,
    body: test ? 'Open this test request to confirm delivery' : 'Review a request in SETI',
    kind: test ? 'test' : 'needs_you',
    tag,
    url: (test ? '/#settings/notifications/' : '/#requests/') + tag,
  }
}

async function send(target: PushRecipient, message: NotificationPayload, at: number) {
  const { tag } = message
  const [answer] = await deliverAll([target], message, { ttl: 300, urgency: 'high', topic: topicOf(tag) })
  if (answer === undefined) {
    throw new HttpError(503, 'Push unavailable')
  }
  const { status, delivered } = answer
  const retry = status === null || status === 408 || status === 429 || status >= 500
  await sql`UPDATE decision_push SET accepted_at=${delivered ? at : null},
 attempts=CASE WHEN ${retry || delivered} THEN attempts ELSE 3 END, due_at=${at}::bigint + attempts*30000
 WHERE tag=${tag} AND device_id=${target.device_id}`
  return answer
}

export async function testDecision(device?: string) {
  const target = (await pushDevices.targets()).find((t) => t.device_id === device)
  if (target === undefined) {
    throw new HttpError(404, 'Turn on push on this device first')
  }
  const scope = await notifyScopes.get(target.device_id)
  if (scope.requests === false) {
    throw new HttpError(409, 'Enable requests on this device first')
  }
  const at = Date.now()
  const tag = `test-${randomUUID()}`
  await sql`INSERT INTO decision_push(tag,device_id,due_at,attempts) VALUES(${tag},${target.device_id},${at},1)`
  const answer = await send(target, payload(tag, 'SETI test request', true), at)
  return { sent: Number(answer.delivered), failed: Number(!answer.delivered), answers: [answer] }
}

async function attempt(item: Decision, target: PushRecipient, at: number) {
  const tag = tagOf(item.key)
  const id = target.device_id
  const due = at + (pageFocused(at) ? grace : 0)
  await sql`INSERT INTO decision_push(tag,device_id,due_at) VALUES(${tag},${id},${due}) ON CONFLICT DO NOTHING`
  // Lease before contacting the provider. A crash can delay retry but cannot mark a request accepted.
  const claim = await sql`UPDATE decision_push SET attempts=attempts+1,due_at=${at + 90000}
 WHERE tag=${tag} AND device_id=${id} AND due_at<=${at} AND attempts<3
 AND accepted_at IS NULL AND resolved_at IS NULL
 AND NOT EXISTS(SELECT FROM decision_push WHERE tag=${tag} AND seen_at IS NOT NULL)
 AND EXISTS(SELECT FROM push_device WHERE device_id=${id} AND endpoint=${target.endpoint})
 RETURNING attempts`
  if (claim.length === 0) {
    return
  }
  const scope = await notifyScopes.get(id)
  const current = (await pending(at, item.task_id)).find((row) => row.key === item.key)
  if (current === undefined || !allowed(scope, current)) {
    return
  }
  const title = scope.private_requests === false ? `${current.title} needs you` : 'SETI needs you'
  await send(target, payload(tag, title), at)
}

async function dispatch(items: Decision[], at: number) {
  if (items.length === 0) {
    return
  }
  const [targets, scopes, devices, held] = await Promise.all([
    pushDevices.targets(),
    notifyScopes.all(),
    pushDevices.list(),
    sql<{ tag: string; device_id: string }[]>`SELECT tag,device_id FROM decision_push
 WHERE tag=ANY(${items.map((row) => tagOf(row.key))}::text[]) AND (seen_at IS NOT NULL OR accepted_at IS NOT NULL OR attempts>=3 OR due_at>${at} OR resolved_at IS NOT NULL)`,
  ])
  const skip = new Set(held.map((row) => row.tag + row.device_id))
  for (const item of items) {
    const created = Date.parse(item.created_at)
    const tag = tagOf(item.key)
    if (!item.eligible || created < at - lifetime || skip.has(tag)) {
      continue
    }
    for (const target of targets) {
      const device = devices.find((d) => d.device_id === target.device_id)
      if (
        device !== undefined &&
        !skip.has(tag + target.device_id) &&
        created >= Date.parse(device.created_at) &&
        allowed(scopes.get(target.device_id) ?? DEFAULT_NOTIFY_SCOPE, item)
      ) {
        await attempt(item, target, at)
      }
    }
  }
}

/** A formal decision replaces the legacy free-text blocked push, including for EA watches. */
export async function handlesDecision(taskId: string) {
  const at = Date.now()
  const items = (await pending(at, taskId)).filter((item) => !item.key.startsWith('share:'))
  await dispatch(items, at)
  return items.length > 0
}

export async function reconcileDecisions(at = Date.now()) {
  const items = await pending(at)
  const tags = items.map((item) => tagOf(item.key))
  await sql`UPDATE decision_push SET resolved_at=${at} WHERE resolved_at IS NULL AND
 ((tag LIKE 'decision-%' AND due_at<${at} AND NOT(tag=ANY(${tags}::text[]))) OR (tag LIKE 'test-%' AND due_at<${at - 300000}))`
  await sql`DELETE FROM decision_push WHERE resolved_at<${at - 7 * 86400000}`
  await dispatch(items, at)
}

export function startDecisionPush() {
  const tick = () => {
    inBackground('decision push', async () => {
      try {
        await reconcileDecisions()
      } finally {
        setTimeout(tick, 5000).unref()
      }
    })
  }
  tick()
}
