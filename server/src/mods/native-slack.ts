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
import { downloadSlackFile, readSlackThread } from '../slack/web-thread.js'
import { isConversation, isSlackTs } from '../sources/refs.js'
import { connectionRows, type ConnectionRow } from '../store/connections.js'
import { publishDownload } from '../workspace/download.js'
import { modCommands } from './points.js'

type Action = 'read' | 'save'
const key = (action: Action) => `${manifest.id}.${action}`
const busy = new Set<string>()
const channelId = z.string().max(21).refine(isConversation)
const argsSchema = z.strictObject({ task: z.string(), channel: channelId, ts: z.string().refine(isSlackTs) })
const saveSchema = argsSchema.extend({ file: z.string().regex(fileId) })
const forbidden = () =>
  new HttpError(403, 'This agent needs a Slack connection and an explicit channel grant in Settings, Mods.')

interface Binding {
  id: string
  grants: unknown
  revision: string
  files: boolean
}

function matches({ grants, id, revision }: Binding, task: string, channel?: string) {
  if (typeof grants !== 'string') {
    return false
  }
  return grants.split(',').some((pair) => {
    const parts = pair.trim().split('/')
    return (
      parts.length === 4 &&
      parts[2] === id &&
      parts[3] === revision &&
      parts[0] === task &&
      channelId.safeParse(parts[1]).success &&
      (channel === undefined || parts[1] === channel)
    )
  })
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
      COALESCE(f.value = 'true'::jsonb, false) AS files FROM mod_settings m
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
  if (!settings || !matches(settings, task, channel)) {
    return undefined
  }
  const [agent, row] = await Promise.all([tasks.get(task), connectionRows.get(settings.id)])
  if (agent?.archived_at !== null || agent.seti_control === 'off' || !row || !slackKey(row)) {
    return undefined
  }
  return { ...row, revision: settings.revision, root: agent.root, files: settings.files }
}

export async function canReadSlack(taskId: string, files = false) {
  if (!modCommands.get(key(files ? 'save' : 'read'))) {
    return false
  }
  const row = await grant(taskId)
  return row !== undefined && (!files || row.files)
}

async function run(action: Action, { caller, args }: ModCommandCall) {
  const started = Date.now()
  const target = action === 'save' ? saveSchema.parse(args) : argsSchema.parse(args)
  const { task, channel, ts } = target
  const active = modCommands.get(key(action))
  if (caller.source !== 'agent' || caller.agent !== task || !active) {
    throw forbidden()
  }
  const row = await grant(task, channel)
  if (!row || (action === 'save' && !row.files)) {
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
        next.root !== row.root ||
        Date.now() - started > 55_000 ||
        modCommands.get(key(action)) !== active
      ) {
        throw forbidden()
      }
    }
    const token = await connectionValue(row)
    if (token === null || !/^xox[bp]-[\w-]+$/.test(token)) {
      throw new HttpError(409, 'Set a Slack bot or user token in Connections.')
    }
    await current()
    if ('file' in target && typeof target.file === 'string') {
      const file = await downloadSlackFile({ channel, ts, id: target.file }, token, current)
      return await publishDownload(
        { id: task, root: row.root },
        { provider: 'Slack', name: file.name },
        file.bytes,
        current,
      )
    }
    const result = await readSlackThread({ channel, ts }, token, fetch, row.files)
    const clean = await scrubRelayedResult(task, result)
    await current()
    await audit.record({
      actor: 'agent',
      kind: 'mod.action_run',
      subject_type: 'mod',
      subject_id: manifest.id,
      summary: `Read a Slack thread in ${channel}`,
      detail: { mod: manifest.id, action: 'read', task, channel, messages: result.messages.length },
    })
    return clean
  } finally {
    busy.delete(row.id)
  }
}

export const nativeSlack: ModDefinition = {
  manifest,
  server(api) {
    api.registerCommand('read', async (call) => run('read', call))
    api.registerCommand('save', async (call) => run('save', call))
  },
}
