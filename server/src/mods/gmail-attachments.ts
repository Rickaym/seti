import type { ModCommandCall, ModDefinition } from '@seti/mod-api'
import manifest from '@seti/mod-gmail-attachments/seti-mod.json' with { type: 'json' }
import { isRecord } from '@seti/shared'
import { z } from 'zod'
import { tasks } from '../db.js'
import { listGmailAttachments, saveGmailAttachment } from '../gmail/download.js'
import { seenMessage } from '../gmail/reads.js'
import { HttpError } from '../http.js'
import { readHostConfig } from '../mcp-borrowed.js'
import { GMAIL_HOST } from '../messaging/profiles.js'
import { taskMcpChoices } from '../store/mcp.js'
import { modCommands } from './points.js'

const target = z.object({
  server: z.string().regex(/^[\w-]{1,128}$/),
  message: z.string().regex(/^[a-f0-9]{1,32}$/i),
  task: z.string().min(1),
})
const attachment = z.string().regex(/^[a-f0-9]{64}$/)

/** Defaults alone never authorize the host to fetch files using a saved sign-in. */
export async function attachmentServers(taskId: string) {
  const choices = await taskMcpChoices.followed(taskId)
  const { mcpServers } = readHostConfig()
  if (!isRecord(mcpServers)) {
    return []
  }
  return Object.entries(mcpServers)
    .filter(
      ([server, entry]) =>
        choices[server] === true &&
        target.shape.server.safeParse(server).success &&
        isRecord(entry) &&
        entry.type === 'http' &&
        entry.url === `https://${GMAIL_HOST}/mcp/v1` &&
        entry.headers === undefined,
    )
    .map(([name]) => name)
}

async function run(action: 'list' | 'save', { caller, args }: ModCommandCall) {
  const { server, message, task } = target.parse(args)
  if (caller.source !== 'agent' || caller.agent !== task) {
    throw new HttpError(403, 'Only the calling agent can request its own attachments.')
  }
  const key = `${manifest.id}.${action}`
  const active = modCommands.get(key)
  const check = async () => {
    const current = await tasks.get(task)
    if (
      current?.archived_at !== null ||
      current.seti_control === 'off' ||
      !(await attachmentServers(task)).includes(server)
    ) {
      throw new HttpError(403, 'This agent needs explicit access to the Gmail server.')
    }
    if (!active || modCommands.get(key) !== active || seenMessage(task, server, message) === null) {
      throw new HttpError(
        403,
        'Enable Gmail attachments and read the message with this server in the current turn first.',
      )
    }
    return current
  }
  const agent = await check()
  const recheck = async () => {
    if ((await check()).root !== agent.root) {
      throw new HttpError(409, 'The agent workspace changed. Try again.')
    }
  }
  if (action === 'list') {
    const files = await listGmailAttachments(server, message)
    await recheck()
    return { files }
  }
  return saveGmailAttachment(agent, { server, messageId: message, id: attachment.parse(args.attachment) }, recheck)
}

export const gmailAttachments: ModDefinition = {
  manifest,
  server(api) {
    api.registerCommand('list', async (call) => run('list', call))
    api.registerCommand('save', async (call) => run('save', call))
  },
}
