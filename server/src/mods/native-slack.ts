import type { ModCommandCall, ModDefinition } from '@seti/mod-api'
import manifest from '@seti/mod-native-slack/seti-mod.json' with { type: 'json' }
import { VALUE_PLACEHOLDER } from '@seti/shared'
import { z } from 'zod'
import { audit } from '../audit.js'
import { connectionValue } from '../connection-values.js'
import { sql, tasks } from '../db.js'
import { HttpError } from '../http.js'
import { scrubRelayedResult } from '../output-scrub-task.js'
import { readSlackThread } from '../slack/web-thread.js'
import { isConversation, isSlackTs } from '../sources/refs.js'
import { connectionRows, type ConnectionRow } from '../store/connections.js'
import { modCommands } from './points.js'

const key = `${manifest.id}.read`
const busy = new Set<string>()
const channelId = z.string().max(21).refine(isConversation)
const argsSchema = z.strictObject({ task: z.string(), channel: channelId, ts: z.string().refine(isSlackTs) })
const forbidden = () =>
  new HttpError(403, 'This agent needs a Slack connection and an explicit channel grant in Settings, Mods.')

interface Binding {
  id: string
  grants: unknown
  revision: string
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
    SELECT c.id, g.value AS grants, s.updated_at AS revision FROM mod_settings m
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
  return { ...row, revision: settings.revision }
}

export async function canReadSlack(taskId: string) {
  return modCommands.get(key) !== undefined && (await grant(taskId)) !== undefined
}

async function read({ caller, args }: ModCommandCall) {
  const { task, channel, ts } = argsSchema.parse(args)
  const active = modCommands.get(key)
  if (caller.source !== 'agent' || caller.agent !== task || !active) {
    throw forbidden()
  }
  const row = await grant(task, channel)
  if (!row) {
    throw forbidden()
  }
  if (busy.has(row.id)) {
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
        modCommands.get(key) !== active
      ) {
        throw forbidden()
      }
    }
    const token = await connectionValue(row)
    if (token === null || !/^xox[bp]-[\w-]+$/.test(token)) {
      throw new HttpError(409, 'Set a Slack bot or user token in Connections.')
    }
    await current()
    const result = await readSlackThread(channel, ts, token)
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
    api.registerCommand('read', read)
  },
}
