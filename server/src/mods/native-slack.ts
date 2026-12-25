import type { ModCommandCall, ModDefinition } from '@seti/mod-api'
import manifest from '@seti/mod-native-slack/seti-mod.json' with { type: 'json' }
import { VALUE_PLACEHOLDER } from '@seti/shared'
import { z } from 'zod'
import { audit } from '../audit.js'
import { connectionValue } from '../connection-values.js'
import { sql, tasks } from '../db.js'
import { HttpError } from '../http.js'
import { scrubRelayedResult } from '../output-scrub-task.js'
import { fileId } from '../slack/files.js'
import { downloadSlackFile, readSlackHistory, readSlackThread } from '../slack/web-thread.js'
import { isConversation, isSlackTs } from '../sources/refs.js'
import { connectionRows, type ConnectionRow } from '../store/connections.js'
import { threadFollows } from '../store/threads.js'
import { publishDownload } from '../workspace/download.js'
import { modCommands } from './points.js'

type Action = 'read' | 'save' | 'history' | 'channels'
const key = (action: Action) => `${manifest.id}.${action}`
const busy = new Set<string>()
const channelId = z.string().max(21).refine(isConversation)
const callerSchema = z.strictObject({ task: z.string() })
const historySchema = callerSchema.extend({ channel: channelId, before: z.string().refine(isSlackTs).optional() })
const argsSchema = z.strictObject({ task: z.string(), channel: channelId, ts: z.string().refine(isSlackTs) })
const saveSchema = argsSchema.extend({ file: z.string().regex(fileId) })
const forbidden = () =>
  new HttpError(403, 'This agent needs a Slack connection and an explicit channel grant in Settings, Mods.')

interface Binding {
  id: string
  grants: unknown
  revision: string
  files: boolean
  history: boolean
}

function channelsFor({ grants, id, revision }: Binding, task: string) {
  const channels = new Set<string>()
  if (typeof grants === 'string') {
    for (const pair of grants.split(',')) {
      const [agent, channel, account, stamp, extra] = pair.trim().split('/')
      if (
        agent === task &&
        account === id &&
        stamp === revision &&
        extra === undefined &&
        channel !== undefined &&
        channelId.safeParse(channel).success
      ) {
        channels.add(channel)
      }
    }
  }
  return channels
}

function slackKey(row: ConnectionRow) {
  return (
    row.kind === 'key' &&
    !row.body &&
    row.hosts.length === 1 &&
    row.hosts[0] === 'slack.com' &&
    row.header?.name.toLowerCase() === 'authorization' &&
    row.header.template === `Bearer ${VALUE_PLACEHOLDER}` &&
    row.slots.value !== undefined
  )
}

/** Switching connections or rotating a secret requires a fresh channel grant. */
async function binding() {
  const [settings] = await sql<Binding[]>`
    SELECT c.id, g.value AS grants, s.updated_at AS revision,
      COALESCE(f.value = 'true'::jsonb, false) AS files,
      COALESCE(h.value = 'true'::jsonb, false) AS history FROM mod_settings m
      LEFT JOIN mod_settings h ON h.mod_id = m.mod_id AND h.key = 'history'
      LEFT JOIN mod_settings f ON f.mod_id = m.mod_id AND f.key = 'files'
      JOIN mod_settings g ON g.mod_id = m.mod_id AND g.key = 'grants'
      JOIN connection c ON c.id = (m.value #>> '{}')
      JOIN connection_secret cs ON cs.connection_id = c.id AND cs.slot = 'value'
      JOIN secret s ON s.name = cs.secret
    WHERE m.mod_id = ${manifest.id} AND m.key = 'connection'
      AND g.updated_at >= m.updated_at AND g.updated_at >= s.updated_at
      AND NOT EXISTS (SELECT FROM credential_profile_connection pc WHERE pc.connection_id = c.id)
      AND NOT EXISTS (SELECT FROM channel_poller p WHERE p.secrets::jsonb ? c.name)`
  return settings
}

/** Caller grants are per agent and channel. No permission follows from a shared credential. */
async function grant(task: string, channel?: string) {
  const settings = await binding()
  if (!settings) {
    return undefined
  }
  const channels = channelsFor(settings, task)
  if (channels.size === 0 || (channel !== undefined && !channels.has(channel))) {
    return undefined
  }
  const [agent, row] = await Promise.all([tasks.get(task), connectionRows.get(settings.id)])
  if (agent?.archived_at !== null || agent.seti_control === 'off' || !row || !slackKey(row)) {
    return undefined
  }
  return {
    ...row,
    revision: settings.revision,
    root: agent.root,
    files: settings.files,
    history: settings.history,
    channels,
  }
}

function permits(action: Action, row: { files: boolean; history: boolean }) {
  return (action !== 'save' || row.files) && (action !== 'history' || row.history)
}

const actions: readonly Action[] = ['channels', 'history', 'read', 'save']

/** One grant lookup for the whole tool catalog. Calls always recheck their exact channel. */
export async function slackToolNames(taskId: string): Promise<Set<string>> {
  const row = await grant(taskId)
  const names = new Set<string>()
  for (const action of actions) {
    if (row && permits(action, row) && modCommands.get(key(action))) {
      names.add(`mod_native-slack_${action}`)
    }
  }
  return names
}

/** Reuse the user's existing follows without creating, changing or stopping any of them. */
async function listChannels(task: string, channels: ReadonlySet<string>) {
  const rows = await threadFollows.forTask(task)
  const follows = rows
    .filter(
      (row) =>
        row.service === 'slack' &&
        channels.has(row.channel) &&
        row.stopped_at === null &&
        (row.ends_at === null || Date.parse(row.ends_at) > Date.now()) &&
        (row.every || isSlackTs(row.thread)),
    )
    .map((row) => ({ channel: row.channel, ts: row.every ? null : row.thread }))
  return { channels: [...channels], follows }
}

function targetOf(action: Action, args: unknown) {
  switch (action) {
    case 'channels':
      return { action, ...callerSchema.parse(args) } as const
    case 'history':
      return { action, ...historySchema.parse(args) } as const
    case 'save':
      return { action, ...saveSchema.parse(args) } as const
    case 'read':
      return { action, ...argsSchema.parse(args) } as const
  }
}

async function run(action: Action, { caller, args }: ModCommandCall) {
  const started = Date.now()
  const target = targetOf(action, args)
  const { task } = target
  const channel = target.action === 'channels' ? undefined : target.channel
  const active = modCommands.get(key(action))
  if (caller.source !== 'agent' || caller.agent !== task || !active) {
    throw forbidden()
  }
  const row = await grant(task, channel)
  if (!row || !permits(action, row)) {
    throw forbidden()
  }
  if (busy.has(row.id) || busy.size >= 2) {
    throw new HttpError(429, 'A Slack read is in progress. Try again shortly.')
  }
  busy.add(row.id)
  try {
    const current = async () => {
      const next = await grant(task, channel)
      if (
        next?.id !== row.id ||
        next.revision !== row.revision ||
        next.updated_at !== row.updated_at ||
        next.files !== row.files ||
        next.history !== row.history ||
        [...row.channels].some((id) => !next.channels.has(id)) ||
        next.root !== row.root ||
        Date.now() - started > 55_000 ||
        modCommands.get(key(action)) !== active
      ) {
        throw forbidden()
      }
    }
    if (target.action === 'channels') {
      const listed = await listChannels(task, row.channels)
      await current()
      return listed
    }
    const token = await connectionValue(row)
    if (token === null || !/^xox[bp]-[\w-]+$/.test(token)) {
      throw new HttpError(409, 'Set a Slack bot or user token in Connections.')
    }
    await current()
    if (target.action === 'save') {
      const file = await downloadSlackFile({ channel: target.channel, ts: target.ts, id: target.file }, token, current)
      return await publishDownload(
        { id: task, root: row.root },
        { provider: 'Slack', name: file.name },
        file.bytes,
        current,
      )
    }
    const result =
      target.action === 'read'
        ? await readSlackThread({ channel: target.channel, ts: target.ts }, token, fetch, row.files)
        : await readSlackHistory({ channel: target.channel, before: target.before }, token)
    const clean = await scrubRelayedResult(task, result)
    await current()
    await audit.record({
      actor: 'agent',
      kind: 'mod.action_run',
      subject_type: 'mod',
      subject_id: manifest.id,
      summary: `Read Slack ${action === 'history' ? 'history' : 'thread'} in ${target.channel}`,
      detail: { mod: manifest.id, action, task, channel: target.channel, messages: result.messages.length },
    })
    return clean
  } finally {
    busy.delete(row.id)
  }
}

export const nativeSlack: ModDefinition = {
  manifest,
  server(api) {
    api.registerCommand('channels', async (call) => run('channels', call))
    api.registerCommand('history', async (call) => run('history', call))
    api.registerCommand('read', async (call) => run('read', call))
    api.registerCommand('save', async (call) => run('save', call))
  },
}
