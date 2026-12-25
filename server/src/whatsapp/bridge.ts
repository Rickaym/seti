import { provesProgram } from '@seti/shared'
import { z } from 'zod'
import { HttpError } from '../http.js'
import { hostedEntries } from '../mcp-host.js'
import { WHATSAPP_PROFILE } from '../messaging/profiles.js'
import { localConnection, localToken } from './local-install.js'

const MAX_REPLY = 16 * 1024
const CONNECTION = z.object({
  state: z.string().max(40),
  connected: z.boolean(),
  paired: z.boolean(),
  qrCode: z.string().max(1024).nullish(),
  qrExpiresAt: z.string().max(64).nullish(),
})

/** Only pinned host entries can use either an explicit endpoint or the exact local layout. */
async function target(name: string) {
  const entry = (await hostedEntries()).find((e) => e.name === name)
  if (!entry || !provesProgram(WHATSAPP_PROFILE.proof, [entry.command, ...entry.args].join(' '))) {
    throw new HttpError(403, 'Enable Host for this WhatsApp MCP server before managing its bridge.')
  }
  const local = await localToken(entry)
  if (local !== null) {
    return { base: null, token: local }
  }
  const { WHATSAPP_API_URL: base, WHATSAPP_BRIDGE_TOKEN: token } = entry.env
  const match = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})\/api\/?$/u.exec(base ?? '')
  if (!match || Number(match[2]) > 65535) {
    throw new HttpError(
      409,
      'Check WHATSAPP_API_URL in the host MCP environment. Use http://127.0.0.1:8080/api with your bridge port.',
    )
  }
  if (token === undefined || !/^\S{16,1024}$/u.test(token)) {
    throw new HttpError(
      409,
      'Check WHATSAPP_BRIDGE_TOKEN in the host MCP environment. Use 16 to 1024 characters without spaces or a Bearer prefix.',
    )
  }
  const host = match[1] === '[::1]' ? '[::1]' : '127.0.0.1'
  return { base: `http://${host}:${String(match[2])}/api/connection`, token }
}

async function bodyOf(response: Response) {
  const reader: ReadableStreamDefaultReader<Uint8Array> | undefined = response.body?.getReader()
  if (!reader) {
    throw new HttpError(502, 'The bridge returned no status.')
  }
  const chunks: Uint8Array[] = []
  let size = 0
  for (let result = await reader.read(); !result.done; result = await reader.read()) {
    size += result.value.byteLength
    if (size > MAX_REPLY) {
      await reader.cancel()
      throw new HttpError(502, 'The bridge status was too large.')
    }
    chunks.push(result.value)
  }
  return CONNECTION.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}

/** Render only fresh linked-device codes. Older bridges omit the URL prefix. */
function pairingCode(code: string | null | undefined, expires: string | null | undefined) {
  const until = Date.parse(expires ?? '')
  const now = Date.now()
  if (code === null || code === undefined || !(until > now && until <= now + 120_000)) {
    return null
  }
  const payload = code.replace(/^https:\/\/wa\.me\/settings\/linked_devices#/u, '')
  const fields = payload.split(',')
  if (fields.length < 4 || fields.length > 5 || !fields.every((part) => /^[A-Za-z0-9+/@=_-]+$/u.test(part))) {
    return null
  }
  return { code, expires: until }
}

async function request(base: string | null, token: string, reconnect: boolean) {
  if (base === null) {
    return localConnection(token, reconnect)
  }
  return fetch(reconnect ? `${base}/reconnect` : base, {
    method: reconnect ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(5_000),
  })
}

async function check(base: string | null, token: string, reconnect: boolean) {
  const response = await request(base, token, reconnect)
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 401 || response.status === 403) {
      throw new HttpError(502, 'The bridge rejected authentication. Check its token.')
    }
    if (response.status === 404) {
      throw new HttpError(502, 'Update the WhatsApp bridge to a release with connection management.')
    }
    throw new HttpError(502, 'The WhatsApp bridge could not report its status.')
  }
  const status = await bodyOf(response)
  const pairing =
    status.state === 'pairing' && !status.connected && !status.paired
      ? pairingCode(status.qrCode, status.qrExpiresAt)
      : null
  return { connected: status.connected, paired: status.paired, outdated: status.state === 'outdated', pairing }
}

/** No server-provided error, account identifier or token ever reaches the browser. */
export async function bridgeConnection(name: string, reconnect: boolean) {
  const before = await target(name)
  let result
  try {
    result = await check(before.base, before.token, reconnect)
  } catch (e) {
    if (e instanceof HttpError) {
      throw e
    }
    throw new HttpError(
      502,
      'Could not read the WhatsApp connection. Check that the local bridge is running and supports pairing.',
    )
  }
  const after = await target(name)
  if (before.base !== after.base || before.token !== after.token) {
    throw new HttpError(409, 'Bridge settings changed. Check again.')
  }
  return result
}
