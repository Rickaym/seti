import { modManifest, type ChannelSecret } from '@seti/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { sql } from '../db.js'
import { auditEvents } from '../store/audit.js'
import { channelStore } from '../store/channels.js'
import { USER_AUTH } from '../test-auth.js'
import { withBundledMods } from '../test-mods.js'
import { webhookSources } from './sources.js'

withBundledMods()

const SOURCE = 'whatsapp-bridge.whatsapp'
const TOKEN = ['bridge', 'token', 'for', 'tests'].join('-')
const OTHER = ['another', 'bridge', 'token'].join('-')

const message = (messageId: string, extra: Record<string, unknown> = {}) => ({
  sender: '15550100001',
  senderName: 'Ada',
  content: 'Are you free at six?',
  chatJID: '15550100001@s.whatsapp.net',
  isFromMe: false,
  messageId,
  ...extra,
})

const adapter = () => {
  const source = webhookSources.get(SOURCE)
  if (source === undefined) {
    throw new Error(`${SOURCE} is not registered`)
  }
  return source.adapter
}

const request = (body: unknown, headers: Record<string, string> = {}) => ({
  headers: new Headers({ 'content-type': 'application/json', ...headers }),
  body: Buffer.from(JSON.stringify(body)),
})

describe('the WhatsApp bridge sender', () => {
  it('takes the bridge token in X-Bridge-Token and asks the user to paste it', () => {
    const info = webhookSources.get(SOURCE)?.info
    expect(info).toMatchObject({ signature: 'X-Bridge-Token', secret: 'sender', secret_label: 'Bridge token' })
    expect(info?.steps.join(' ')).toContain('WEBHOOK_URL')
    expect(info?.steps.join(' ')).toContain('WHATSAPP_BRIDGE_TOKEN')
    const { verify } = adapter()
    const now = Date.now()
    expect(verify(request(message('a'), { 'x-bridge-token': TOKEN }), TOKEN, now)).toEqual({ ok: true })
    expect(verify(request(message('a'), { 'x-bridge-token': OTHER }), TOKEN, now)).toEqual({
      ok: false,
      reason: 'token mismatch',
    })
    expect(verify(request(message('a')), TOKEN, now)).toEqual({ ok: false, reason: 'missing signature' })
    expect(verify(request(message('a'), { authorization: `Bearer ${TOKEN}` }), TOKEN, now).ok).toBe(false)
  })

  it('reads the delivery id from messageId and hashes the body without one', () => {
    const { deliveryId } = adapter()
    expect(deliveryId(request(message('3EB0AAAA')))).toBe('3EB0AAAA')
    expect(deliveryId(request(message('')))).toBeNull()
  })

  it('never hands the token header to the parser', async () => {
    const { parse } = adapter()
    const parsed = await parse(message('m'), new Headers({ 'x-bridge-token': TOKEN }), {
      channelName: 'WhatsApp',
      mapping: {},
    })
    expect(parsed).toMatchObject({ kind: 'event', fields: { title: 'Message from Ada' } })
  })

  it('sends the token and a fresh message id in each test sample', () => {
    const { sample } = adapter()
    const first = sample(TOKEN, 'nonce-1')
    const second = sample(TOKEN, 'nonce-2')
    expect(first.headers['x-bridge-token']).toBe(TOKEN)
    expect(JSON.parse(first.body)).toMatchObject({ messageId: 'nonce-1', isFromMe: false })
    expect(JSON.parse(second.body)).toMatchObject({ messageId: 'nonce-2' })
  })

  it('refuses a manifest that names the delivery id twice', () => {
    const manifest = {
      id: 'twice',
      name: 'Twice',
      version: '1.0.0',
      seti: '^1.28',
      description: 'x',
      contributes: {
        channelSources: [
          {
            id: 'x',
            kind: 'webhook',
            title: 'X',
            description: 'x',
            signature: { scheme: 'token', header: 'X-Token' },
            delivery: 'X-Id',
            deliveryField: 'id',
            secret: 'sender',
            setup: 'x',
          },
        ],
      },
    }
    expect(modManifest.safeParse(manifest).success).toBe(false)
    const once = { ...manifest.contributes.channelSources[0], delivery: undefined }
    expect(modManifest.safeParse({ ...manifest, contributes: { channelSources: [once] } }).success).toBe(true)
  })
})

describe('WhatsApp bridge deliveries at /hooks/<id>', () => {
  const app = createApp()
  const headers = { host: '127.0.0.1:3006', ...USER_AUTH, 'content-type': 'application/json' }
  const create = async (body: Record<string, unknown>) => {
    const res = await app.request('/api/channels', { method: 'POST', headers, body: JSON.stringify(body) })
    return { status: res.status, data: ((await res.json()) as { data: ChannelSecret }).data }
  }
  const deliver = async (path: string, payload: unknown, token: string | null) =>
    app.request(path, {
      method: 'POST',
      headers: {
        host: '127.0.0.1:3006',
        'content-type': 'application/json',
        ...(token === null ? {} : { 'x-bridge-token': token }),
      },
      body: JSON.stringify(payload),
    })

  beforeEach(async () => {
    await sql`DELETE FROM ea_inbox`
  })

  it('waits for the pasted token, then takes each message once and leaves out own messages', async () => {
    const waiting = await create({ name: 'Waiting', preset: SOURCE })
    expect(waiting.data).toMatchObject({ secret: null, channel: { secret_pending: 'paste' } })
    expect((await deliver(waiting.data.channel.path, message('w'), TOKEN)).status).toBe(401)

    const created = await create({ name: 'WhatsApp', preset: SOURCE, secret: TOKEN, subscribe_ea: true })
    expect(created.data.secret).toBeNull()
    const { path, id } = created.data.channel
    expect(path).toBe(`/hooks/${id}`)
    const audit = await auditEvents.latest('system.channel_created')
    expect(JSON.stringify(audit)).not.toContain(TOKEN)

    const first = await deliver(path, message('3EB0AAAA'), TOKEN)
    expect(await first.json()).toEqual({ data: { status: 'accepted', reason: 'sent to the EA inbox' }, meta: {} })
    const again = await deliver(path, message('3EB0AAAA', { chatName: 'renamed' }), TOKEN)
    expect(await again.json()).toMatchObject({ data: { status: 'duplicate' } })
    const own = await deliver(path, message('3EB0BBBB', { isFromMe: true }), TOKEN)
    expect(await own.json()).toMatchObject({ data: { status: 'ignored', reason: 'own message' } })

    const log = await channelStore.deliveries(id, 50)
    expect(log.map((delivery) => delivery.delivery_id)).toContain('3EB0AAAA')
    expect(JSON.stringify(log)).not.toContain(TOKEN)
  })

  it('refuses a missing or wrong token with the 401 every sender gets', async () => {
    const created = await create({ name: 'WhatsApp', preset: SOURCE, secret: TOKEN })
    const generic = await create({ name: 'Generic', preset: 'generic' })
    const unsigned = await deliver(generic.data.channel.path, message('g'), null)
    const wrong = await deliver(created.data.channel.path, message('x'), OTHER)
    const missing = await deliver(created.data.channel.path, message('y'), null)
    const expected = { status: unsigned.status, body: await unsigned.text() }
    expect(expected.status).toBe(401)
    expect({ status: missing.status, body: await missing.text() }).toEqual(expected)
    expect(wrong.status).toBe(401)
    expect(await wrong.json()).toEqual({ error: { title: 'Refused', detail: 'token mismatch' } })
    const unknown = await deliver('/hooks/AAAAAAAAAAAAAAAAAAAAAAAA', message('z'), TOKEN)
    expect(unknown.status).toBe(404)
  })
})
