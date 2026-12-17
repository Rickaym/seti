import type http from 'node:http'
import { Readable } from 'node:stream'
import {
  eaChatInput,
  eaIcePatchInput,
  eaOfferInput,
  eaPromptAnswer,
  eaToolsAnswer,
  type EaNotRunning,
} from '@seti/shared'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ZodType } from 'zod'
import { track } from '../analytics/track.js'
import { audit } from '../audit.js'
import { claimSend, releaseSend, sendKey } from '../client-sends.js'
import { EA_SOCKET } from '../config.js'
import { credential } from '../credentials.js'
import { recordChatReply, repeatedChat } from '../ea-chat-sends.js'
import { fromDelegate } from '../ea-guard.js'
import {
  EaSocketUnsafe,
  EaTimeout,
  EaUnreachable,
  eaAsk,
  eaRequest,
  type EaRequest,
  type EaSocket,
} from '../ea-socket.js'
import { errorText } from '../error-text.js'
import { fail, ok, validJson } from '../http.js'

const BODY_MAX = 512 * 1024
const NO_STORE = 'no-store'

type Unreachable = (c: Context, reason: string) => Response

const notRunning: Unreachable = (c, reason) => fail(c, 503, 'EA is not running', reason)

/** Asks the EA about its live call, or ends it; null when it cannot answer. */
export async function eaCall(socket: EaSocket, method: 'GET' | 'DELETE'): Promise<unknown> {
  try {
    const answer = await eaAsk(socket, { method, path: '/call', body: null })
    return answer?.status === 200 ? answer.body : null
  } catch {
    return null
  }
}

/** Why the EA's socket gave no answer, for a page to show. */
function unreachedReason(socket: EaSocket, e: EaUnreachable | EaSocketUnsafe): string {
  return e instanceof EaSocketUnsafe
    ? `Seti sent the EA nothing: ${e.message}`
    : `Nothing answers at ${socket.path} (${e.message})`
}

/** Streams the EA's answer back with its status; only the content type crosses over. */
async function relay(c: Context, socket: EaSocket, forward: EaRequest, unreachable = notRunning) {
  c.header('cache-control', NO_STORE)
  let res: http.IncomingMessage
  try {
    res = await eaRequest(socket, forward)
  } catch (e) {
    if (e instanceof EaUnreachable || e instanceof EaSocketUnsafe) {
      return unreachable(c, unreachedReason(socket, e))
    }
    return fail(c, e instanceof EaTimeout ? 504 : 502, 'EA did not answer', errorText(e))
  }
  const headers = new Headers({ 'cache-control': NO_STORE })
  const type = res.headers['content-type']
  if (type !== undefined) {
    headers.set('content-type', type)
  }
  const status = res.statusCode ?? 502
  const empty = status === 204 || status === 304
  if (empty) {
    res.resume()
  }
  return new Response(empty ? null : Readable.toWeb(res), { status, headers })
}

const CHAT_SUMMARY_CHARS = 80

const clip = (text: string) =>
  text.length > CHAT_SUMMARY_CHARS ? `${text.slice(0, CHAT_SUMMARY_CHARS - 3).trimEnd()}...` : text

const limit = bodyLimit({
  maxSize: BODY_MAX,
  onError: (c) => fail(c, 413, 'Request too large', 'The EA request body is too large'),
})

/** Health polls from every page, so a bot that is not running is an answer, not an error. */
const reportNotRunning: Unreachable = (c, reason) => c.json<EaNotRunning>({ running: false, reason })

interface Checked<T> {
  path: string
  schema: ZodType<T>
  what: string
}

/** A read-only answer of the running EA, checked against its schema before a page reads it. */
async function relayChecked<T>(c: Context, socket: EaSocket, { path, schema, what }: Checked<T>) {
  const res = await relay(c, socket, { method: 'GET', path, body: null }, reportNotRunning)
  if (!res.ok) {
    return res
  }
  const answer = schema.safeParse(await res.json().catch(() => null))
  if (!answer.success) {
    return fail(c, 502, 'EA did not answer', `The EA sent ${what} Seti cannot read`)
  }
  return ok(c, answer.data)
}

/** The EA's whole prompt is for the user to read; the EA and agents have no use for it. */
const relayPrompt = async (c: Context, socket: EaSocket) =>
  fromDelegate()
    ? fail(c, 403, 'Forbidden', "The EA's prompt is for the user to read in Seti")
    : relayChecked(c, socket, { path: '/prompt', schema: eaPromptAnswer, what: 'a prompt' })

/** Sends a typed message to the bot and audits it once the bot takes it. */
async function relayChat(c: Context, socket: EaSocket, input: { text: string }) {
  const res = await relay(c, socket, { method: 'POST', path: '/chat', body: JSON.stringify(input) })
  if (res.ok) {
    track('ea_message_typed', {})
    await audit.record({
      actor: 'user',
      kind: 'ea.chat_message',
      subject_type: 'ea',
      summary: `Sent the EA "${clip(input.text)}"`,
      detail: { text: input.text },
    })
  }
  return res
}

/** Forwards the EA endpoints to the EA's unix socket; bodies are validated, then sent as is. */
export function eaRoutes(path: string = EA_SOCKET, token: string | null = credential('local-token-ea')): Hono {
  const socket: EaSocket = { path, token }
  const app = new Hono()
  app
    .get('/health', async (c) => relay(c, socket, { method: 'GET', path: '/health', body: null }, reportNotRunning))
    .get('/tools', async (c) => relayChecked(c, socket, { path: '/tools', schema: eaToolsAnswer, what: 'a tool list' }))
    .get('/prompt', async (c) => relayPrompt(c, socket))
    .get('/ice', async (c) => relay(c, socket, { method: 'GET', path: '/ice', body: null }))
    .post('/offer', limit, validJson(eaOfferInput), async (c) =>
      relay(c, socket, { method: 'POST', path: '/offer', body: await c.req.text() }),
    )
    .patch('/offer', limit, validJson(eaIcePatchInput), async (c) =>
      relay(c, socket, { method: 'PATCH', path: '/offer', body: await c.req.text() }),
    )
    .post('/chat', limit, validJson(eaChatInput), async (c) => {
      const { client_id: clientId, ...input } = c.req.valid('json')
      const key = sendKey('ea_chat', 'ea', clientId)
      if (key !== null && (await claimSend(key)).state !== 'run') {
        return repeatedChat(key)
      }
      const release = async () => (key === null ? undefined : releaseSend(key))
      const res = await relayChat(c, socket, input).catch(async (e: unknown) => {
        await release()
        throw e
      })
      if (!res.ok) {
        await release()
        return res
      }
      return key === null ? res : recordChatReply(res, key)
    })
  return app
}
