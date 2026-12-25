import {
  agentUrl,
  ASKED_IN_REPLY,
  ATTENTION_TIERS,
  classifyFailure,
  failed,
  needsYou,
  NO_CLOSING_LINE,
  STEP_UP_REFUSAL,
  type AgentNotifyKind,
  type EaInboxItem,
  type NotificationPayload,
  type NotificationSettings,
  type NotificationStatus,
  type PushDeviceInput,
  type PushHealth,
  pushHealthOf,
  type Task,
  type TaskEvent,
  type TaskStatus,
  type TestNotificationResult,
} from '@seti/shared'
import { audit } from './audit.js'
import { inBackground } from './background.js'
import { firstLine } from './closing-line.js'
import { tasks } from './db.js'
import { handlesDecision } from './decision-push.js'
import { eaCarries, routeAttention } from './ea-attention.js'
import { errorText } from './error-text.js'
import { HttpError } from './http.js'
import { needsYouCount } from './needs-you-count.js'
import { audienceOf } from './notify-scope.js'
import { onScreen } from './presence.js'
import {
  deliverAll,
  deliveredCount,
  endpointProblem,
  publicKey,
  request,
  topicOf,
  vapidKeys,
  type Delivery,
} from './push-send.js'
import { reasonIsNews } from './question-pushes.js'
import { DIRECT, type SettingsWrite } from './settings-write.js'
import { notificationSettings, pushDevices, type PushRecipient } from './store/notifications.js'
import { attentionOf } from './task-attention.js'
import { refreshBlocked } from './task-blocked.js'
import { askedQuestion } from './turn-asking.js'

/** How long a push service keeps a notification for a device that is offline. */
const TURN_TTL_S = 12 * 60 * 60
const TEST_TTL_S = 60

/** The line a push about the agent reads; the widget shows the same reason line. */
export async function notifyBody(task: Task, kind: AgentNotifyKind): Promise<string> {
  if (kind === 'finished') {
    return task.closing_line ?? NO_CLOSING_LINE
  }
  if (task.blocked !== null) {
    return firstLine(task.blocked)
  }
  if (task.asking) {
    const question = await askedQuestion(task)
    return question === null ? ASKED_IN_REPLY : `Asks: ${question}`
  }
  if (task.status === 'error') {
    return classifyFailure(task.last_error ?? '', { sandboxed: task.sandbox, runtime: task.runtime }).title
  }
  return task.status === 'interrupted' ? 'Cut off by a restart' : 'Needs you'
}

/** Devices with push that hear about the agent's workspace and do not show the agent now. */
async function agentTargets(task: Pick<Task, 'id' | 'workspace_id'>, at: number): Promise<PushRecipient[]> {
  const [targets, hears] = await Promise.all([pushDevices.targets(), audienceOf(task.workspace_id)])
  return targets.filter((target) => hears(target.device_id) && !onScreen(target.device_id, task.id, at))
}

/** The last state each agent notified about, so the status event and turn end of one send once. */
const notified = new Map<string, string>()
const NOTIFIED_KEPT = 500

function firstTime(task: Task, mark: string): boolean {
  const key = `${mark}@${task.updated_at}`
  if (notified.get(task.id) === key) {
    return false
  }
  notified.delete(task.id)
  notified.set(task.id, key)
  for (const old of notified.keys()) {
    if (notified.size <= NOTIFIED_KEPT) {
      break
    }
    notified.delete(old)
  }
  return true
}

/** One push about an agent; `mark` tells the pushes about one state of it apart. */
interface AgentPush {
  kind: AgentNotifyKind
  mark: string
  body: () => Promise<string>
}

function turnPreference(task: Task, kind: AgentNotifyKind) {
  if (kind === 'finished') {
    return { turn: 'finished' as const }
  }
  return failed(task.status) ? { turn: 'failure' as const } : {}
}

async function pushAgent(task: Task, push: AgentPush, at: number): Promise<number> {
  if (task.notifications_muted || task.archived_at !== null || !firstTime(task, push.mark)) {
    return 0
  }
  if (push.kind === 'needs_you' && !failed(task.status) && (await handlesDecision(task.id))) {
    return 0
  }
  if (push.mark === 'needs_you' && !(await reasonIsNews(task))) {
    return 0
  }
  if (await eaCarries(task.id)) {
    return 0
  }
  const event = {
    tier: 'active',
    ...turnPreference(task, push.kind),
    needsYou: push.kind === 'needs_you',
    workspaceId: task.workspace_id,
  } as const
  if ((await routeAttention(event, at)) !== 'push') {
    return 0
  }
  const targets = await agentTargets(task, at)
  if (targets.length === 0) {
    return 0
  }
  const payload: NotificationPayload = {
    title: task.title,
    body: await push.body(),
    tag: push.kind === 'finished' ? `finished-${task.id}` : task.id,
    url: agentUrl(task.id),
    kind: push.kind,
    badge: await needsYouCount(),
  }
  const delivery: Delivery = {
    ttl: TURN_TTL_S,
    urgency: push.kind === 'needs_you' ? 'high' : 'normal',
    topic: topicOf(payload.tag),
  }
  return deliveredCount(await deliverAll(targets, payload, delivery))
}

/**
 * Pushes the agent's news to every device that hears about its workspace and does not show it
 * now, when the attention router picks a push: the EA's item carries an agent it watches, and a
 * page with focus raises a toast. Returns how many devices got it.
 */
export async function notifyAgent(task: Task, kind: AgentNotifyKind, at = Date.now()): Promise<number> {
  return pushAgent(task, { kind, mark: kind, body: async () => notifyBody(task, kind) }, at)
}

/** Pushes once more for a question the agent still waits on, under the rules of its first push. */
export async function remindAsking(task: Task, at = Date.now()): Promise<number> {
  const body = async () => {
    const question = await askedQuestion(task)
    return question === null ? 'Still waits on your answer' : `Still waits: ${question}`
  }
  return pushAgent(task, { kind: 'needs_you', mark: 'still_waits', body }, at)
}

/**
 * A turn's end decides whether its open questions hold the agent, so the reason line is worked
 * out first: the agent then gets one push, as needing the user or as finished, never both.
 */
async function notifyStatus(taskId: string, status: TaskStatus): Promise<void> {
  await refreshBlocked(taskId)
  const task = await tasks.get(taskId)
  const kind = task === undefined ? null : await attentionOf(task, status)
  if (task !== undefined && kind !== null) {
    await notifyAgent(task, kind)
  }
}

/** Turn-end listener: tells devices the turn finished, or that the agent needs the user. */
export function notifyTurnEnd(taskId: string, status: TaskStatus): void {
  inBackground('notifications', async () => notifyStatus(taskId, status))
}

/**
 * Pushes a blocked agent's reason: one push per reason, as the task's update time marks it, and
 * one per question group.
 */
async function notifyBlocked(taskId: string): Promise<void> {
  const task = await tasks.get(taskId)
  if (task !== undefined && task.blocked !== null) {
    await notifyAgent(task, 'needs_you')
  }
}

/**
 * Task event listener: a status that needs the user notifies at once, even within a turn, as does
 * a new reason the agent waits on the user, such as a permission request.
 */
export function notifyStatusEvent(taskId: string, event: TaskEvent): void {
  if (event.type === 'status' && needsYou(event.status)) {
    inBackground('notifications', async () => notifyStatus(taskId, event.status))
  } else if (event.type === 'blocked' && event.blocked !== null) {
    inBackground('notifications', async () => notifyBlocked(taskId))
  }
}

/** Agents a restart cut off need the user; startup tells the devices. */
export function notifyInterrupted(taskIds: readonly string[]): void {
  for (const id of taskIds) {
    notifyTurnEnd(id, 'interrupted')
  }
}

/** Whether push reaches any device, for the status bar's health. */
export async function pushHealth(at = Date.now()): Promise<PushHealth> {
  return pushHealthOf(await pushDevices.list(), at)
}

const SEEN_EVERY_MS = 10 * 60 * 1000
const seenAt = new Map<string, number>()

/** Notes that a Seti page is open on the device, at most once in ten minutes per device. */
export function noteSeen(deviceId: string, at = Date.now()): void {
  if (at - (seenAt.get(deviceId) ?? 0) < SEEN_EVERY_MS) {
    return
  }
  seenAt.set(deviceId, at)
  inBackground('notifications', async () => pushDevices.seen(deviceId, new Date(at).toISOString()))
}

export async function notificationStatus(): Promise<NotificationStatus> {
  const [key, settings, devices] = await Promise.all([publicKey(), notificationSettings.get(), pushDevices.list()])
  return { public_key: key, settings, devices }
}

export async function changeNotificationSettings(
  change: Partial<NotificationSettings>,
  write: SettingsWrite = DIRECT,
): Promise<NotificationStatus> {
  const before = await notificationSettings.get()
  const next: NotificationSettings = { ...before, ...change }
  if (
    next.finished !== before.finished ||
    next.failures !== before.failures ||
    ATTENTION_TIERS.some((tier) => next[tier] !== before[tier])
  ) {
    await notificationSettings.set(next, write.db)
    await write.after(async () =>
      audit.record({
        actor: 'user',
        kind: 'system.notifications_changed',
        subject_type: 'system',
        summary: `Notifications: ${ATTENTION_TIERS.map((tier) => [tier, next[tier]].join(' ')).join(', ')}`,
        detail: { ...next },
      }),
    )
  }
  return notificationStatus()
}

/**
 * Saves a device's subscription after checking Seti can encrypt to it and may reach it. With
 * `ownOnly`, a row another browser session took meanwhile is refused with a passkey check.
 */
export async function savePushDevice(
  deviceId: string,
  input: PushDeviceInput,
  sessionId: string | null = null,
  ownOnly = false,
): Promise<NotificationStatus> {
  const problem = endpointProblem(input.subscription.endpoint)
  if (problem !== null) {
    throw new HttpError(400, problem)
  }
  const target: PushRecipient = { device_id: deviceId, ...input.subscription, label: input.label }
  let pair: Awaited<ReturnType<typeof vapidKeys>>
  try {
    pair = await vapidKeys()
  } catch (e) {
    throw new HttpError(409, `Seti cannot send push notifications: ${errorText(e)}`)
  }
  try {
    request(target, { title: '', body: '', tag: '', url: '/', kind: 'test' }, pair, {
      ttl: TEST_TTL_S,
      urgency: 'normal',
      topic: 'check',
    })
  } catch (e) {
    throw new HttpError(400, `The subscription keys do not work: ${errorText(e)}`)
  }
  if (!(await pushDevices.put(target, sessionId, ownOnly))) {
    throw new HttpError(403, STEP_UP_REFUSAL)
  }
  await audit.record({
    actor: 'user',
    kind: 'system.notifications_changed',
    subject_type: 'system',
    summary: `Push notifications on for ${input.label}`,
    detail: { device: input.label },
  })
  return notificationStatus()
}

/** Removes a device's push; with `ownOnly`, only while `sessionId` still holds it. */
export async function removePushDevice(deviceId: string, sessionId: string | null = null, ownOnly = false) {
  const label = await pushDevices.remove(deviceId, sessionId, ownOnly)
  if (label === null && ownOnly && (await pushDevices.sessionOf(deviceId)) !== undefined) {
    throw new HttpError(403, STEP_UP_REFUSAL)
  }
  if (label === null) {
    throw new HttpError(404, 'That device gets no push notifications')
  }
  await audit.record({
    actor: 'user',
    kind: 'system.notifications_changed',
    subject_type: 'system',
    summary: `Push notifications off for ${label}`,
    detail: { device: label },
  })
}

/** Pushes a test to one device, or to all; it skips mutes, settings and what pages show. */
export async function sendTestNotification(deviceId?: string): Promise<TestNotificationResult> {
  if ((await publicKey()) === null) {
    throw new HttpError(409, 'Seti cannot send push notifications without its secret key')
  }
  const targets = (await pushDevices.targets()).filter(
    (target) => deviceId === undefined || target.device_id === deviceId,
  )
  if (targets.length === 0) {
    throw new HttpError(404, deviceId === undefined ? 'No device gets notifications yet' : 'Turn on push first')
  }
  const payload: NotificationPayload = {
    title: 'Seti',
    body: 'Notifications work on this device',
    tag: 'seti-test',
    url: '/#settings/notifications',
    kind: 'test',
  }
  const delivery: Delivery = { ttl: TEST_TTL_S, urgency: 'high', topic: 'seti-test' }
  const answers = await deliverAll(targets, payload, delivery)
  const sent = deliveredCount(answers)
  return { sent, failed: answers.length - sent, answers }
}

/**
 * Pushes an EA item the attention router sent to the phone, in its notice's own words. One about
 * an agent goes to the devices that hear about its workspace, and to none while the agent is
 * muted; any other goes to every device.
 */
export async function pushEaItem(item: EaInboxItem, at = Date.now()): Promise<number> {
  const taskId = item.task_id
  const task = taskId === null ? undefined : await tasks.get(taskId)
  if (task?.notifications_muted === true) {
    return 0
  }
  if (
    task !== undefined &&
    item.kind === 'watch_event' &&
    item.event === 'needs_you' &&
    (await handlesDecision(task.id))
  ) {
    return 0
  }
  const targets = task === undefined ? await pushDevices.targets() : await agentTargets(task, at)
  const payload: NotificationPayload = {
    title: item.source,
    body: item.title,
    tag: taskId ?? `ea-${String(item.id)}`,
    url: taskId === null ? '/#ea' : agentUrl(taskId),
    kind: 'ea',
    badge: await needsYouCount(),
  }
  const delivery: Delivery = {
    ttl: TURN_TTL_S,
    urgency: item.urgent ? 'high' : 'normal',
    topic: topicOf(payload.tag),
  }
  return deliveredCount(await deliverAll(targets, payload, delivery))
}

/**
 * Pushes to every device, whatever the settings: a mod's kind the host checked, disk, sign-in,
 * a runtime that cannot start.
 * `targets` are the devices taken earlier, for news that drops some of them before it is sent.
 */
export async function pushToEveryDevice(
  payload: NotificationPayload,
  urgency: Delivery['urgency'] = 'normal',
  targets?: readonly PushRecipient[],
): Promise<number> {
  const delivery: Delivery = { ttl: TURN_TTL_S, urgency, topic: topicOf(payload.tag) }
  return deliveredCount(await deliverAll(targets ?? (await pushDevices.targets()), payload, delivery))
}

/** Mutes or unmutes an agent's notifications for every device. */
export async function setTaskNotificationsMuted(task: Task, muted: boolean): Promise<void> {
  if (task.notifications_muted === muted) {
    return
  }
  await tasks.setNotificationsMuted(task.id, muted)
  await audit.record({
    actor: 'user',
    kind: 'task.notifications_changed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `${muted ? 'Muted' : 'Unmuted'} notifications of task "${task.title}"`,
    detail: { title: task.title, muted },
  })
}
