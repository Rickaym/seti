import {
  archivedRefusal,
  chatSearchQuery,
  teamFileRequest,
  teamMemberInput,
  teamMessagesQuery,
  teamPostInput,
  type TeamMessage,
  type TeamStreamEvent,
} from '@seti/shared'
import { Hono, type Context } from 'hono'
import { streamSSE, type SSEStreamingApi } from 'hono/streaming'
import { z } from 'zod'
import { currentRequestSource } from '../access.js'
import { holdForRequest } from '../browser-session.js'
import { sendKey, sendOnce } from '../client-sends.js'
import { sendFiles } from '../file-handoff.js'
import { HttpError, ok, valid, validJson } from '../http.js'
import { teamSearch } from '../store/search.js'
import { canRead, teamMessages, USER_READER, type TeamReader } from '../store/team.js'
import { requireTask } from '../tasks.js'
import { subscribeTeam } from '../team-events.js'
import { updateMember } from '../team-member.js'
import { receiptMessage, windowWithReceipts, withReceipts } from '../team-receipts.js'
import { replyToMention } from '../team-reply.js'
import { postTeamMessage, teamMemberOf, teamRoster } from '../team.js'

const KEEPALIVE_MS = 15_000
const BACKLOG = 50
const CATCH_UP = 500

const taskParam = z.object({ taskId: z.string().min(1).max(100) })

function lastEventId(header: string | undefined): number | undefined {
  const id = Number(header)
  return Number.isSafeInteger(id) && id > 0 ? id : undefined
}

/** The user reads every message; the EA reads public ones and its own direct messages. */
const readerOf = (): TeamReader => (currentRequestSource()?.via === 'ea' ? { kind: 'ea' } : USER_READER)

/** The messages a stream opens with: the newest, those the client missed, or the newest again. */
async function opening(
  reader: TeamReader,
  after: number | undefined,
): Promise<{ reset: boolean; backlog: TeamMessage[] }> {
  const missed = after === undefined ? null : await teamMessages.list(reader, CATCH_UP + 1, after)
  if (missed !== null && missed.length <= CATCH_UP) {
    return { reset: false, backlog: await withReceipts(missed) }
  }
  return { reset: missed !== null, backlog: await withReceipts(await teamMessages.list(reader, BACKLOG)) }
}

/** Whether the stream passes the event on: messages the reader sees, receipts only to the user. */
function streamed(reader: TeamReader, event: TeamStreamEvent): boolean {
  if (event.type === 'message') {
    return canRead(reader, event.message)
  }
  return event.type === 'member' || reader.kind === 'user'
}

/** Writes one event and returns the stream's new cursor; a receipt goes with its message. */
async function writeEvent(sse: SSEStreamingApi, event: TeamStreamEvent, cursor: number): Promise<number> {
  if (event.type === 'message' && event.message.id > cursor) {
    await sse.writeSSE({ event: 'message', id: String(event.message.id), data: JSON.stringify(event.message) })
    return event.message.id
  }
  if (event.type === 'member') {
    await sse.writeSSE({ event: 'member', data: JSON.stringify(event.member) })
  }
  const message = event.type === 'receipt' ? await receiptMessage(event.message_id) : null
  if (message !== null) {
    await sse.writeSSE({ event: 'receipt', data: JSON.stringify(message) })
  }
  return cursor
}

/** Recent or missed messages, then new ones; a `reset` replaces a gap too long to fill. */
const streamTeam = (c: Context, after: number | undefined) =>
  streamSSE(c, async (sse) => {
    const reader = readerOf()
    const queue: TeamStreamEvent[] = []
    let wake: (() => void) | null = null
    const unsubscribe = subscribeTeam((event) => {
      if (!streamed(reader, event)) {
        return
      }
      queue.push(event)
      wake?.()
    })
    const release = holdForRequest(() => {
      sse.abort()
    })
    sse.onAbort(() => {
      release()
      unsubscribe()
      wake?.()
    })
    const { reset, backlog } = await opening(reader, after)
    let cursor = backlog.at(-1)?.id ?? after ?? 0
    const first = { event: reset ? 'reset' : 'backlog', data: JSON.stringify(backlog) }
    await sse.writeSSE(cursor === 0 ? first : { ...first, id: String(cursor) })
    while (!sse.aborted) {
      const event = queue.shift()
      if (event !== undefined) {
        cursor = await writeEvent(sse, event, cursor)
      } else {
        await new Promise<void>((resolve) => {
          wake = resolve
          setTimeout(resolve, KEEPALIVE_MS)
        })
        wake = null
        if (queue.length === 0) {
          await sse.writeSSE({ event: 'ping', data: '' })
        }
      }
    }
  })

export const teamRoutes = new Hono()
  .get('/messages', valid('query', teamMessagesQuery), async (c) => {
    const { after, before, around, limit } = c.req.valid('query')
    const reader = readerOf()
    if (around !== undefined) {
      return ok(c, await windowWithReceipts(await teamMessages.around(reader, limit, around)))
    }
    const page =
      before === undefined
        ? await teamMessages.list(reader, limit, after)
        : await teamMessages.before(reader, limit, before)
    return ok(c, await withReceipts(page))
  })
  .get('/search', valid('query', chatSearchQuery), async (c) =>
    ok(c, await teamSearch.search(readerOf(), c.req.valid('query'))),
  )
  .post('/messages', validJson(teamPostInput), async (c) => {
    const { text, reply_to: replyTo, to, client_id: clientId } = c.req.valid('json')
    const fromEa = currentRequestSource()?.via === 'ea'
    if (replyTo !== undefined && !fromEa) {
      throw new HttpError(400, 'Only the EA replies to a mention')
    }
    if (replyTo !== undefined && to !== undefined) {
      throw new HttpError(400, 'A reply goes back to the one who asked; leave out to')
    }
    const author = fromEa ? 'ea' : 'user'
    const post = async () =>
      replyTo === undefined ? postTeamMessage({ kind: author }, text, { to, clientId }) : replyToMention(replyTo, text)
    const key = sendKey('team_post', author, clientId)
    return ok(c, await sendOnce(key, post, { save: (posted) => posted, load: (posted) => posted }))
  })
  .post('/files', validJson(teamFileRequest), async (c) => {
    const { from, ...input } = c.req.valid('json')
    const sender = await requireTask(from)
    if (sender.archived_at !== null) {
      throw new HttpError(409, archivedRefusal(sender.title))
    }
    return ok(c, await sendFiles(sender, input, { actor: 'user' }))
  })
  .get('/members', async (c) => ok(c, await teamRoster()))
  .get('/members/:taskId', valid('param', taskParam), async (c) =>
    ok(c, await teamMemberOf(c.req.valid('param').taskId)),
  )
  .patch('/members/:taskId', valid('param', taskParam), validJson(teamMemberInput), async (c) =>
    ok(c, await updateMember(c.req.valid('param').taskId, c.req.valid('json'), 'user')),
  )
  .get('/stream', valid('query', z.object({ after: z.coerce.number().int().min(0).optional() })), (c) =>
    streamTeam(c, c.req.valid('query').after ?? lastEventId(c.req.header('Last-Event-ID'))),
  )
