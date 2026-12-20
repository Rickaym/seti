import type { IncomingMessage, ServerResponse } from 'node:http'
import https from 'node:https'
import { answer, noValue } from './egress-answers.js'

export type CodexCredential = () => Promise<{ token: string | null; accountId?: string | undefined }>

/** No caller-controlled destination, path, cookies, redirect handling or authorization headers. */
export async function serveCodex(req: IncomingMessage, res: ServerResponse, credential?: CodexCredential) {
  if (req.method !== 'POST' || req.url !== '/codex/responses' || credential === undefined) {
    answer(res, 403, 'Codex account access is unavailable.')
    return
  }
  const login = await credential().catch(noValue)
  if (
    login?.accountId === undefined ||
    login.token === null ||
    !/^[!-~]+$/.test(login.token) ||
    !/^[!-~]+$/.test(login.accountId)
  ) {
    answer(res, 401, 'Sign in to ChatGPT in Seti settings.')
    return
  }
  const headers: Record<string, string> = {
    authorization: `Bearer ${login.token}`,
    'chatgpt-account-id': login.accountId,
    'content-type': 'application/json',
    accept: 'text/event-stream',
    originator: 'seti',
  }
  for (const name of [
    'user-agent',
    'session_id',
    'conversation_id',
    'x-codex-turn-metadata',
    'x-codex-turn-state',
    'content-encoding',
    'openai-beta',
  ]) {
    const value = req.headers[name]
    if (typeof value === 'string') {
      headers[name] = value
    }
  }
  const upstream = https.request(
    'https://chatgpt.com/backend-api/codex/responses',
    { method: 'POST', headers },
    (response) => {
      for (const name of ['content-type', 'content-encoding', 'x-request-id', 'x-codex-turn-state', 'retry-after']) {
        const value = response.headers[name]
        if (value !== undefined) {
          res.setHeader(name, value)
        }
      }
      res.writeHead(response.statusCode ?? 502)
      response.on('error', () => {
        res.destroy()
      })
      response.pipe(res)
    },
  )
  upstream.on('error', () => {
    answer(res, 502, 'Cannot reach the Codex model service.')
  })
  res.on('close', () => {
    upstream.destroy()
  })
  req.pipe(upstream)
}
